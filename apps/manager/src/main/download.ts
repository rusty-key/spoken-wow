// Resumable download of one file to `<dir>/<name>.zip.part` (a release asset) or `<dir>/<name>.part`
// (a channel blob), renamed into place when it is complete, the right size and (when the server
// gave one) the right sha256.
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { CancelledError, PlainError, formatBytes, isAbortError, sleep, throwIfAborted } from './errors'
import { t } from './i18n'
import { log } from './state'
import { loadPackScanner, type NativeDownloadIo } from './pack-scanner'

export interface DownloadOptions {
  url: string
  /** Where the file goes; created when missing. */
  dir: string
  /** File name without extension, e.g. `quests-audio-1.2.0`. */
  baseName: string
  /** Appended to `baseName` (default `.zip`). */
  ext?: string
  /** Who published the file, for the error messages (default `GitHub`). */
  source?: string
  expectedSize: number
  /** `sha256:<hex>`. */
  digest?: string
  signal?: AbortSignal
  onProgress?: (received: number, total: number, bytesPerSecond: number) => void
  /** Called before the checksum of a large file is computed. */
  onVerify?: () => void
  userAgent?: string
  fetchImpl?: typeof fetch
  /** Attempts on a network error (default 3). */
  attempts?: number
  /** First wait between attempts in ms (default 1000, doubled each time). */
  backoffMs?: number
  /** How long the server may stay silent before the attempt gives up, in ms (default 60000). */
  stallMs?: number
}

export interface DownloadResult {
  file: string
  /** Bytes fetched in this run (0 when a finished file was reused). */
  fetched: number
}

export function zipPathFor(dir: string, baseName: string): string {
  return path.join(dir, `${baseName}.zip`)
}

const mismatch = (source: string): string => t('download.mismatch', { source })

function wantedHash(digest: string | undefined): string | null {
  const m = digest ? /^sha256:([0-9a-f]{64})$/i.exec(digest) : null
  return m ? m[1]!.toLowerCase() : null
}

async function withDownloadIo<T>(
  signal: AbortSignal | undefined,
  run: (io: NativeDownloadIo) => Promise<T | null | undefined>
): Promise<T> {
  throwIfAborted(signal)
  const { DownloadIo } = loadPackScanner()
  const io = new DownloadIo()
  const cancel = () => io.cancel()
  signal?.addEventListener('abort', cancel, { once: true })
  try {
    const result = await run(io)
    if (result == null) throw new CancelledError()
    return result
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
}

export async function sha256OfFile(file: string, signal?: AbortSignal): Promise<string> {
  const digest = await withDownloadIo(signal, (io) => io.hash(file))
  throwIfAborted(signal)
  return digest
}

export async function findMissingBlobs(
  dir: string,
  wanted: Map<string, number>,
  signal?: AbortSignal
): Promise<[string, number][]> {
  if (wanted.size === 0) return []
  const raw = await withDownloadIo(signal, (io) => io.checkBlobs(dir, JSON.stringify([...wanted])))
  const missing: [string, number][] = []
  for (const { hash, size, remove } of JSON.parse(raw) as { hash: string; size: number; remove: boolean }[]) {
    throwIfAborted(signal)
    if (remove) await fs.promises.rm(path.join(dir, hash), { force: true })
    missing.push([hash, size])
  }
  return missing
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await fs.promises.stat(file)).size
  } catch {
    return 0
  }
}

async function removeQuiet(file: string): Promise<void> {
  await fs.promises.rm(file, { force: true }).catch(() => undefined)
}

class Retryable extends Error {}

// A connection can stay open with nothing coming, and net.fetch has no time limit of its own: without this the
// download would sit at the same percentage until the player cancels it.
const STALL_MS = 60_000

/** What the server said identifies the file, saved beside the `.part` so a resume can prove it is the same file. */
interface Validator {
  etag?: string
  lastModified?: string
}

function metaOf(part: string): string {
  return `${part}.meta`
}

function readValidator(part: string): Validator | null {
  try {
    const v = JSON.parse(fs.readFileSync(metaOf(part), 'utf8')) as Validator
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

/** The `If-Range` value: a strong ETag, else the date. Weak ETags are not allowed there. */
function ifRangeOf(v: Validator): string | null {
  if (v.etag && !v.etag.startsWith('W/')) return v.etag
  return v.lastModified ?? null
}

async function removePart(part: string): Promise<void> {
  await removeQuiet(part)
  await removeQuiet(metaOf(part))
}

/** Checks a finished file; deletes it and throws in plain words when it is wrong. */
async function verifyFile(file: string, opts: DownloadOptions, hash?: string): Promise<void> {
  const size = await sizeOf(file)
  if (opts.expectedSize > 0 && size !== opts.expectedSize) {
    await removeQuiet(file)
    log(`Download size mismatch: got ${size}, expected ${opts.expectedSize}.`)
    throw new PlainError(mismatch(opts.source ?? 'GitHub'))
  }
  const want = wantedHash(opts.digest)
  if (want) {
    let got: string
    if (hash) got = hash
    else {
      opts.onVerify?.()
      got = await sha256OfFile(file, opts.signal)
    }
    if (got !== want) {
      await removeQuiet(file)
      log('Download checksum mismatch.')
      throw new PlainError(mismatch(opts.source ?? 'GitHub'))
    }
  }
}

/** Downloads (or resumes) the asset and returns the finished `.zip`. */
export async function downloadAsset(opts: DownloadOptions): Promise<DownloadResult> {
  const doFetch = opts.fetchImpl ?? fetch
  await fs.promises.mkdir(opts.dir, { recursive: true })
  const zip = path.join(opts.dir, `${opts.baseName}${opts.ext ?? '.zip'}`)
  const part = `${zip}.part`
  const attempts = opts.attempts ?? 3

  // A finished file kept from an earlier run: reuse it when it is still good.
  if ((await sizeOf(zip)) > 0) {
    try {
      await verifyFile(zip, opts)
      opts.onProgress?.(opts.expectedSize, opts.expectedSize, 0)
      return { file: zip, fetched: 0 }
    } catch (err) {
      if (isAbortError(err)) throw err
      // verifyFile removed it; fetch it again.
    }
  }

  let fetched = 0
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    throwIfAborted(opts.signal)
    try {
      await attemptOnce()
      return { file: zip, fetched }
    } catch (err) {
      if (!(err instanceof Retryable)) throw err
      lastError = err
      log(`Download attempt ${attempt} failed: ${err.message}`)
      if (attempt < attempts) await sleep((opts.backoffMs ?? 1000) * 2 ** (attempt - 1), opts.signal)
    }
  }
  throw new PlainError(
    t('download.stopped', { why: lastError instanceof Error ? lastError.message : 'network error' })
  )

  async function attemptOnce(): Promise<void> {
    const attempt = new AbortController()
    let timer: NodeJS.Timeout | undefined
    const watchNetwork = (waiting: boolean): void => {
      clearTimeout(timer)
      if (waiting) timer = setTimeout(() => attempt.abort(new Retryable('the server stopped sending data')), opts.stallMs ?? STALL_MS)
    }
    try {
      await transfer(attempt.signal, watchNetwork)
    } finally {
      watchNetwork(false)
      // net.fetch only lets go of a request through its signal. Dropping the body after a failed write or a bad
      // answer would leave the request paused and holding its connection.
      attempt.abort()
    }
  }

  async function transfer(attempt: AbortSignal, watchNetwork: (waiting: boolean) => void): Promise<void> {
    let existing = await sizeOf(part)
    let saved = existing > 0 ? readValidator(part) : null
    // A part with no record beside it cannot be shown to belong to this file: start again.
    if (existing > 0 && !saved) {
      await removePart(part)
      existing = 0
    }
    if (opts.expectedSize > 0 && existing > opts.expectedSize) {
      await removePart(part)
      existing = 0
      saved = null
    }

    if (opts.expectedSize > 0 && existing === opts.expectedSize) {
      await finish()
      return
    }

    const headers: Record<string, string> = {
      'User-Agent': opts.userAgent ?? 'SpokenManager',
      Accept: 'application/octet-stream'
    }
    if (existing > 0) {
      headers.Range = `bytes=${existing}-`
      // Only if it is still the same file; otherwise the server sends 200 and the download starts again.
      const ifRange = ifRangeOf(saved ?? {})
      if (ifRange) headers['If-Range'] = ifRange
    }

    let res: Response
    watchNetwork(true)
    try {
      const signal = opts.signal ? AbortSignal.any([opts.signal, attempt]) : attempt
      res = await doFetch(opts.url, { headers, redirect: 'follow', signal })
    } catch (err) {
      if (opts.signal?.aborted) throw new CancelledError()
      if (attempt.aborted) throw attempt.reason
      throw new Retryable(err instanceof Error ? err.message : String(err))
    } finally {
      watchNetwork(false)
    }

    if (res.status === 416) {
      await res.body?.cancel().catch(() => undefined)
      if (existing > 0 && (opts.expectedSize <= 0 || existing === opts.expectedSize)) {
        await finish()
        return
      }
      await removePart(part)
      throw new Retryable('the server did not accept the resume request')
    }
    if (res.status >= 500 || res.status === 429) {
      await res.body?.cancel().catch(() => undefined)
      throw new Retryable(`server answered ${res.status}`)
    }
    if (res.status !== 200 && res.status !== 206) {
      await res.body?.cancel().catch(() => undefined)
      throw new PlainError(
        res.status === 404
          ? t('download.gone', { source: opts.source ?? 'GitHub' })
          : t('download.refused', { source: opts.source ?? 'GitHub', status: res.status })
      )
    }
    if (!res.body) throw new Retryable('empty answer')

    if (res.status === 206) {
      const m = /^bytes (\d+)-/.exec(res.headers.get('content-range') ?? '')
      if (!m || Number(m[1]) !== existing) {
        await res.body.cancel().catch(() => undefined)
        await removePart(part)
        throw new Retryable('the server resumed at the wrong place')
      }
    } else {
      // 200: the server ignored the range (or there was none): start the file again.
      existing = 0
    }

    const base = res.status === 206 ? saved : null
    const etag = res.headers.get('etag') ?? base?.etag
    const lastModified = res.headers.get('last-modified') ?? base?.lastModified
    const fresh: Validator = { ...(etag ? { etag } : {}), ...(lastModified ? { lastModified } : {}) }

    const lengthHeader = Number(res.headers.get('content-length'))
    const total =
      opts.expectedSize > 0
        ? opts.expectedSize
        : Number.isFinite(lengthHeader) && lengthHeader > 0
          ? existing + lengthHeader
          : 0

    const writer = await withDownloadIo(opts.signal, (io) =>
      io.open(part, res.status === 206 ? existing : undefined, wantedHash(opts.digest) !== null)
    )
    let received = existing
    let lastTick = Date.now()
    let lastBytes = received
    let speed = 0
    let lastReport = 0
    const report = (force: boolean): void => {
      const now = Date.now()
      if (!force && now - lastReport < 100) return
      const dt = now - lastTick
      if (dt >= 250) {
        const inst = ((received - lastBytes) * 1000) / dt
        speed = speed === 0 ? inst : speed * 0.7 + inst * 0.3
        lastTick = now
        lastBytes = received
      }
      lastReport = now
      opts.onProgress?.(received, total, Math.round(speed))
    }

    let streamError: unknown = null
    let hash: string | undefined
    try {
      // A 200 must truncate the old bytes before the new validator can describe the part.
      try {
        await fs.promises.writeFile(metaOf(part), JSON.stringify(fresh), 'utf8')
      } catch (err) {
        log('Could not save the download record:', err)
        await removeQuiet(metaOf(part))
      }
      throwIfAborted(opts.signal)
      const stream = Readable.fromWeb(res.body as never, { highWaterMark: 512 * 1024 })
      watchNetwork(true)
      for await (const chunk of stream) {
        // Off during the write: a slow disk is not a silent server.
        watchNetwork(false)
        const buf = chunk as Buffer
        await writer.write(buf)
        received += buf.length
        report(false)
        if (opts.signal?.aborted) {
          stream.destroy()
          throw new CancelledError()
        }
        watchNetwork(true)
      }
    } catch (err) {
      streamError = err
    } finally {
      watchNetwork(false)
      hash = await writer.close()
    }
    report(true)
    fetched += received - existing

    if (streamError) {
      if (opts.signal?.aborted) throw new CancelledError()
      if (attempt.aborted) throw attempt.reason
      if (isAbortError(streamError)) throw new CancelledError()
      throw new Retryable(streamError instanceof Error ? streamError.message : String(streamError))
    }

    throwIfAborted(opts.signal)
    const size = await sizeOf(part)
    if (opts.expectedSize > 0 && size < opts.expectedSize) throw new Retryable(`the connection closed after ${formatBytes(size)}`)
    await finish(hash)
  }

  async function finish(hash?: string): Promise<void> {
    try {
      await verifyFile(part, opts, hash)
    } catch (err) {
      if (!isAbortError(err)) await removeQuiet(metaOf(part))
      throw err
    }
    await fs.promises.rename(part, zip)
    await removeQuiet(metaOf(part))
  }
}
