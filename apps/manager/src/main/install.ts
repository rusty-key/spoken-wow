// Install, update and remove a product on one game. The rules (PLAN.md): never touch a linked
// folder, extract to staging first, move the old folder to a backup, roll back on any failure,
// never touch anything but the product's own folder names.
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import yauzl from 'yauzl'
import type { GameInstall, JobPhase, JobProgress, Product, ReleaseInfo } from '../shared/types'
import { SPOKEN_FOLDERS } from '../shared/products'
import { downloadAsset, zipPathFor } from './download'
import { PlainError, errorCode, formatBytes, isAbortError, sleep, throwIfAborted } from './errors'
import { mainLocale, t } from './i18n'
import {
  linkedCheckoutMessage,
  linkedMessage,
  allowedFolders,
  canWrite,
  checkEntryPath,
  ensureFreeSpace,
  isGameRunning,
  isInside,
  isLinked,
  isLinkedCheckout,
  volumeOf
} from './guard'
import { WORK_DIR, checkOutside, outsideFolders, outsideRoot, outsideWorkDir, tidyOutside } from './outside'
import { getRecord, loadState, log, removeRecord, setRecord, updateState } from './state'

export { WORK_DIR }

export interface FsOps {
  rename(from: string, to: string): Promise<void>
  rm(target: string): Promise<void>
  cp(from: string, to: string): Promise<void>
}

async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rename(from, to)
      return
    } catch (err) {
      const code = errorCode(err)
      if (attempt >= 4 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      await sleep(200 * attempt)
    }
  }
}

export const defaultOps: FsOps = {
  rename: renameWithRetry,
  rm: (target) => fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }),
  cp: (from, to) => fs.promises.cp(from, to, { recursive: true, errorOnExist: true, force: false })
}

export interface JobContext {
  jobId: string
  /** The manager's data folder (state.json lives there). */
  dataPath: string
  downloadsPath: string
  keepDownloads: boolean
  signal?: AbortSignal
  emit: (progress: JobProgress) => void
  userAgent?: string
  fetchImpl?: typeof fetch
  attempts?: number
  backoffMs?: number
  /** Replaces the file operations (tests). */
  ops?: Partial<FsOps>
  /** A repair: the same version put back. Only changes the words of the done message. */
  repair?: boolean
  /** Replaces the running-game check (tests). */
  isRunning?: () => Promise<boolean>
  pinned?: boolean
}

export interface JobResult {
  version?: string
  folders: string[]
  /** Old folders of this product, no longer in the zip, that were moved to the backup. */
  removed: string[]
  gameRunning: boolean
  message: string
}

// ---------------------------------------------------------------- helpers

export function workDir(game: GameInstall): string {
  return path.join(game.addOnsPath, WORK_DIR)
}

export function backupDirFor(game: GameInstall, productId: string): string {
  return path.join(workDir(game), 'backup', productId)
}

async function exists(p: string): Promise<boolean> {
  try {
    await fs.promises.lstat(p)
    return true
  } catch {
    return false
  }
}

async function moveDir(from: string, to: string, ops: FsOps): Promise<void> {
  try {
    await ops.rename(from, to)
  } catch (err) {
    if (errorCode(err) !== 'EXDEV') throw err
    await ops.cp(from, to)
    await ops.rm(from)
  }
}

function reporter(game: GameInstall, product: Product, ctx: JobContext, action: 'install' | 'uninstall', version?: string) {
  let received = 0
  let total = 0
  let bps = 0
  return {
    set(r: number, t: number, s: number): void {
      received = r
      total = t
      bps = s
    },
    send(phase: JobPhase, message?: string): void {
      ctx.emit({
        jobId: ctx.jobId,
        gameId: game.id,
        productId: product.id,
        action,
        phase,
        received,
        total,
        bytesPerSecond: phase === 'downloading' ? bps : 0,
        ...(version ? { version } : {}),
        ...(message ? { message } : {})
      })
    }
  }
}

export function doneMessage(running: boolean, createdNew: boolean, removed: boolean, outside = false): string {
  const base = 'Reload the game (/reload) or restart it to use it.'
  if (removed) return running ? 'The game is running. Reload the game (/reload) or restart it to apply this.' : 'Removed. Reload the game (/reload) or restart it if it is open.'
  // The game finds new files in AddOns on /reload, and those in Sound only when it starts.
  if (outside && !running) return 'If the game is open, restart it to use it.'
  if (running && (createdNew || outside)) return 'The game is running. Restart it to load the new files.'
  return running ? `The game is running. ${base}` : base
}

// ---------------------------------------------------------------- swapping folders in and out

export interface Change {
  folder: string
  /** The extracted folder to move in; none means only remove the current one. */
  staged?: string
  /** The pack's audio outside AddOns, not its AddOns folder. */
  outside?: boolean
}

type Phase = 'start' | 'backingUp' | 'backedUp' | 'placing' | 'placed' | 'restored'
interface JournalEntry {
  folder: string
  hadOld: boolean
  phase: Phase
  outside?: boolean
}
/** Written to `.spoken-manager\staging\journal.json` before every step of a swap, so a crash can be undone at the next start. */
interface JournalFile {
  productId: string
  entries: JournalEntry[]
}

function targetOf(game: GameInstall, entry: { folder: string; outside?: boolean }): string {
  return path.join(entry.outside ? outsideRoot(game) : game.addOnsPath, entry.folder)
}

function savedOf(game: GameInstall, productId: string, entry: { folder: string; outside?: boolean }): string {
  const dir = entry.outside ? path.join(outsideWorkDir(game), 'backup', productId) : backupDirFor(game, productId)
  return path.join(dir, entry.folder)
}

function nameOf(game: GameInstall, entry: JournalEntry): string {
  return entry.outside ? path.relative(game.root, targetOf(game, entry)) : entry.folder
}

function journalPath(game: GameInstall): string {
  return path.join(workDir(game), 'staging', 'journal.json')
}

function saveJournal(game: GameInstall, journal: JournalFile): void {
  const file = journalPath(game)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(journal), 'utf8')
}

function dropJournal(game: GameInstall): void {
  fs.rmSync(journalPath(game), { force: true })
}

const SAFE_FOLDER = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/
const SAFE_PRODUCT = /^[A-Za-z0-9_-]+(\/[a-z0-9]+(-[a-z0-9]+)*)?$/

/**
 * Moves each current folder to the backup, then each staged folder in. Any failure puts every
 * folder back as it was. Returns the folders that did not exist before.
 */
function nothingChanged(err: unknown): PlainError {
  const why = err instanceof Error ? err.message : String(err)
  const hint =
    errorCode(err) === 'EPERM' || errorCode(err) === 'EBUSY' || errorCode(err) === 'EACCES'
      ? t('install.hintInUse')
      : ''
  return new PlainError(t('install.nothingChanged', { why, hint }))
}

export async function applyChanges(
  game: GameInstall,
  productId: string,
  changes: Change[],
  ops: FsOps,
  signal?: AbortSignal
): Promise<{ created: string[] }> {
  const backupDir = backupDirFor(game, productId)
  // The previous backup of this product is replaced (an earlier failed rollback was dealt with before this runs).
  try {
    await ops.rm(backupDir)
    if (changes.some((c) => c.outside)) await ops.rm(path.join(outsideWorkDir(game), 'backup', productId))
  } catch (err) {
    throw nothingChanged(err)
  }
  await fs.promises.mkdir(backupDir, { recursive: true })

  const journal: JournalFile = { productId, entries: [] }
  const step = (entry: JournalEntry, phase: Phase): void => {
    entry.phase = phase
    saveJournal(game, journal)
  }
  try {
    for (const change of changes) {
      throwIfAborted(signal)
      const target = targetOf(game, change)
      const saved = savedOf(game, productId, change)
      const entry: JournalEntry = { folder: change.folder, hadOld: await exists(target), phase: 'start', ...(change.outside ? { outside: true } : {}) }
      journal.entries.push(entry)
      saveJournal(game, journal)
      if (entry.hadOld) {
        step(entry, 'backingUp')
        await fs.promises.mkdir(path.dirname(saved), { recursive: true })
        await moveDir(target, saved, ops)
        step(entry, 'backedUp')
      }
      if (change.staged) {
        step(entry, 'placing')
        await fs.promises.mkdir(path.dirname(target), { recursive: true })
        await moveDir(change.staged, target, ops)
        step(entry, 'placed')
      }
    }
  } catch (err) {
    const failed = await rollback(game, journal, ops)
    if (failed.length > 0) {
      log('Rollback failed for:', failed.join(', '), err)
      if (hasOutsideLeft(journal)) throw new PlainError(t('install.outsideUndoFailed', { failed: failed.join(', ') }))
      throw new PlainError(
        isAbortError(err)
          ? t('install.rollbackCancelled', { failed: failed.join(', '), backupDir })
          : t('install.rollbackFailed', { failed: failed.join(', '), backupDir })
      )
    }
    dropJournal(game)
    if (isAbortError(err)) throw err
    log('Install failed, rolled back:', err)
    throw nothingChanged(err)
  }
  dropJournal(game)
  return { created: journal.entries.filter((j) => !j.hadOld && !j.outside).map((j) => j.folder) }
}

/** Copying the backup into AddOns, as the other messages say, would not put audio kept outside it back. */
function hasOutsideLeft(journal: JournalFile): boolean {
  return journal.entries.some((e) => e.outside && e.phase !== 'restored')
}

/** Puts folders back as the journal says; returns the ones that could not be. Safe to run again: a restored entry is skipped. */
async function rollback(game: GameInstall, journal: JournalFile, ops: FsOps): Promise<string[]> {
  const failed: string[] = []
  for (const entry of [...journal.entries].reverse()) {
    if (entry.phase === 'restored') continue
    const target = targetOf(game, entry)
    const saved = savedOf(game, journal.productId, entry)
    try {
      if (!entry.hadOld) {
        if (entry.phase === 'placing' || entry.phase === 'placed') await ops.rm(target)
      } else if (entry.phase === 'start' || entry.phase === 'backingUp') {
        if (await exists(target)) await ops.rm(saved)
        else if (await exists(saved)) await moveDir(saved, target, ops)
      } else if (await exists(saved)) {
        // Only when the backup is really there: without it the folder in place is the old one already.
        await ops.rm(target)
        await moveDir(saved, target, ops)
      }
      entry.phase = 'restored'
      saveJournal(game, journal)
    } catch (err) {
      log(`Rollback of ${nameOf(game, entry)} failed:`, err)
      failed.push(nameOf(game, entry))
    }
  }
  return failed
}

/**
 * At start, and before any job: if the last swap on this game was cut short (a crash, a power
 * cut, a rollback that failed), put its folders back from the backup. Returns the folders that
 * still could not be restored; the journal stays until they are.
 */
export async function recoverInterrupted(game: GameInstall, ops: FsOps = defaultOps): Promise<string[]> {
  let journal: JournalFile
  try {
    journal = JSON.parse(await fs.promises.readFile(journalPath(game), 'utf8')) as JournalFile
  } catch {
    return []
  }
  const valid =
    journal &&
    typeof journal.productId === 'string' &&
    SAFE_PRODUCT.test(journal.productId) &&
    !journal.productId.includes('..') &&
    Array.isArray(journal.entries)
  if (!valid) {
    log('Ignoring an unreadable swap journal.')
    dropJournal(game)
    return []
  }
  // Only names a swap could have written; anything else in the file is ignored.
  journal.entries = journal.entries.filter(
    (e) => e && typeof e.folder === 'string' && SAFE_FOLDER.test(e.folder) && !/^(wtf|interface|addons)$/i.test(e.folder) && typeof e.hadOld === 'boolean' && typeof e.phase === 'string' &&
      (e.outside === undefined || (e.outside === true && /^Spoken[A-Za-z]+Audio/.test(e.folder)))
  )
  log(`Undoing an interrupted change to ${journal.productId} on ${game.label}.`)
  const failed = await rollback(game, journal, ops)
  if (failed.length === 0) dropJournal(game)
  return failed
}

export async function refuseUnresolved(game: GameInstall, ops: FsOps): Promise<void> {
  const failed = await recoverInterrupted(game, ops)
  if (failed.length > 0) {
    let where = backupDirFor(game, 'the product')
    let outside = false
    try {
      const j = JSON.parse(fs.readFileSync(journalPath(game), 'utf8')) as JournalFile
      where = backupDirFor(game, j.productId)
      outside = hasOutsideLeft(j)
    } catch {
      /* keep the generic path */
    }
    if (outside) throw new PlainError(t('install.outsideUndoFailed', { failed: failed.join(', ') }))
    throw new PlainError(t('install.undoFailed', { failed: failed.join(', '), where }))
  }
}

// ---------------------------------------------------------------- extraction

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: true, validateEntrySizes: true, strictFileNames: true }, (err, zf) =>
      err || !zf ? reject(err ?? new Error('cannot open zip')) : resolve(zf)
    )
  })
}

function openEntry(zf: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((resolve, reject) => {
    zf.openReadStream(entry, (err, stream) => (err || !stream ? reject(err ?? new Error('cannot read entry')) : resolve(stream)))
  })
}

const badZip = (): string => t('install.damaged')

export interface ZipLimits {
  bytes: number
  entries: number
}
const GB = 1024 ** 3
export const OFFICIAL_LIMITS: ZipLimits = { bytes: 6 * GB, entries: 200_000 }
export const COMMUNITY_LIMITS: ZipLimits = { bytes: 2 * GB, entries: 20_000 }

/** Reads the zip's table of contents and returns what it would unpack to; throws in plain words above the limits. */
export async function scanZip(zipFile: string, limits: ZipLimits): Promise<{ entries: number; bytes: number }> {
  let zf: yauzl.ZipFile
  try {
    zf = await openZip(zipFile)
  } catch (err) {
    log('Zip open failed:', err)
    throw new PlainError(badZip())
  }
  return new Promise((resolve, reject) => {
    let entries = 0
    let bytes = 0
    let finished = false
    const fail = (err: Error): void => {
      if (finished) return
      finished = true
      try {
        zf.close()
      } catch {
        /* already closed */
      }
      reject(err)
    }
    zf.on('error', (err) => {
      log('Zip read failed:', err)
      fail(new PlainError(badZip()))
    })
    zf.on('end', () => {
      if (finished) return
      finished = true
      resolve({ entries, bytes })
    })
    zf.on('entry', (entry: yauzl.Entry) => {
      entries++
      bytes += entry.uncompressedSize
      if (entries > limits.entries) {
        return fail(new PlainError(t('install.tooManyEntries', { entries: limits.entries.toLocaleString(mainLocale()) })))
      }
      if (bytes > limits.bytes) {
        return fail(new PlainError(t('install.tooBig', { size: formatBytes(limits.bytes) })))
      }
      zf.readEntry()
    })
    zf.readEntry()
  })
}

/** Streams every entry into `dest`; refuses anything outside `allowed`. */
async function extractZip(
  zipFile: string,
  dest: string,
  allowed: readonly string[],
  signal: AbortSignal | undefined,
  onBytes: (zipBytesDone: number) => void
): Promise<void> {
  let zf: yauzl.ZipFile
  try {
    zf = await openZip(zipFile)
  } catch (err) {
    log('Zip open failed:', err)
    throw new PlainError(badZip())
  }
  await fs.promises.mkdir(dest, { recursive: true })
  let done = 0

  async function handle(entry: yauzl.Entry): Promise<void> {
    throwIfAborted(signal)
    const name = entry.fileName
    if (/^__MACOSX(\/|$)/.test(name)) return
    const check = checkEntryPath(name, allowed)
    if (!check.ok) {
      log(`Zip entry refused (${check.reason}): ${JSON.stringify(name)}`)
      const outside = check.reason === 'folder not allowed' || check.reason === 'file outside a folder'
      throw new PlainError(outside ? t('install.outside', { name: name.split('/')[0] ?? name }) : badZip())
    }
    const mode = (entry.externalFileAttributes >>> 16) & 0o170000
    if (mode === 0o120000) throw new PlainError(badZip())
    if (check.directory) return
    const target = path.resolve(dest, ...check.segments)
    if (!isInside(dest, target) || target === path.resolve(dest)) throw new PlainError(badZip())
    await fs.promises.mkdir(path.dirname(target), { recursive: true })
    const src = await openEntry(zf, entry)
    try {
      await pipeline(src, fs.createWriteStream(target, { flags: 'wx' }), signal ? { signal } : {})
    } catch (err) {
      if (errorCode(err) === 'EEXIST') throw new PlainError(badZip())
      throw err
    }
    done += entry.compressedSize
    onBytes(done)
  }

  await new Promise<void>((resolve, reject) => {
    let finished = false
    const fail = (err: unknown): void => {
      if (finished) return
      finished = true
      try {
        zf.close()
      } catch {
        /* already closed */
      }
      reject(err)
    }
    zf.on('error', (err) => {
      log('Zip read failed:', err)
      fail(new PlainError(badZip()))
    })
    zf.on('end', () => {
      if (finished) return
      finished = true
      resolve()
    })
    zf.on('entry', (entry: yauzl.Entry) => {
      handle(entry).then(() => {
        if (!finished) zf.readEntry()
      }, fail)
    })
    zf.readEntry()
  })
}

/** Checks what was extracted against what the product should hold. Returns its folders. */
async function verifyStaged(product: Product, dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true })
  const names = entries.filter((e) => e.isDirectory()).map((e) => e.name)
  if (names.length === 0 || names.length !== entries.length) throw new PlainError(t('install.wrongFoldersPlain'))
  if (product.folders) {
    // A release from before the section was renamed holds the old folder instead.
    const legacy = product.legacy?.folders
    const expected = legacy && legacy.every((f) => names.includes(f)) ? legacy : product.folders
    const missing = expected.filter((f) => !names.includes(f))
    const extra = names.filter((n) => !expected.includes(n))
    if (missing.length > 0 || extra.length > 0) {
      throw new PlainError(
        t('install.wrongFolders', { missing: missing.join(', ') })
      )
    }
  } else {
    if (!names.includes('Spoken')) throw new PlainError(t('install.noSpokenFolder'))
    const stray = names.filter((n) => !SPOKEN_FOLDERS.includes(n))
    if (stray.length > 0) throw new PlainError(t('install.strayFolder', { folder: stray[0] ?? '' }))
  }
  if (!product.folders || product.kind === 'community') {
    // Spoken's folders and a community pack must each be a loadable add-on; an official voice pack's toc is not required here.
    for (const n of names) {
      if (!(await exists(path.join(dir, n, `${n}.toc`)))) {
        throw new PlainError(t('install.incomplete', { name: n }))
      }
    }
  }
  const order = product.folders ?? SPOKEN_FOLDERS
  return names.sort((a, b) => order.indexOf(a) - order.indexOf(b))
}

// ---------------------------------------------------------------- install

export async function checkWritable(game: GameInstall): Promise<void> {
  if (await isLinkedCheckout(game.addOnsPath)) throw new PlainError(`AddOns: ${linkedCheckoutMessage()}`)
  const notWritable = (): PlainError => new PlainError(t('install.notWritable', { path: game.addOnsPath }))
  if (!(await canWrite(game.addOnsPath))) throw notWritable()
  try {
    await fs.promises.mkdir(game.addOnsPath, { recursive: true })
  } catch (err) {
    // A link to a drive that is not there: its parent is writable, so the check above passes.
    log(`Could not create ${game.addOnsPath}:`, err)
    throw notWritable()
  }
  if (await isLinked(workDir(game))) throw new PlainError(`${WORK_DIR}: ${linkedMessage()}`)
}

const RESERVED = new Set(['wtf', 'interface', 'addons', WORK_DIR])

/**
 * Folders the manager recorded for this product earlier that the new zip no longer holds, and the
 * pack's folder before its section was renamed: real folders only, never linked, never another product's.
 */
export async function staleFolders(game: GameInstall, product: Product, dataPath: string, folders: string[]): Promise<string[]> {
  const state = loadState(dataPath)
  const previous = [...(getRecord(state, game.id, product.id)?.folders ?? []), ...(product.legacy?.folders ?? [])]
  const otherOwned = new Set(
    Object.entries(state.installs[game.id] ?? {})
      .filter(([id]) => id !== product.id)
      .flatMap(([, r]) => r.folders)
  )
  const keep = new Set(folders.map((f) => f.toLowerCase()))
  const out: string[] = []
  for (const f of previous) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(f) || f.endsWith('.') || RESERVED.has(f.toLowerCase())) continue
    if (keep.has(f.toLowerCase()) || otherOwned.has(f) || out.includes(f)) continue
    const target = path.join(game.addOnsPath, f)
    if (!(await exists(target)) || (await isLinked(target))) continue
    if (!(await fs.promises.stat(target)).isDirectory()) continue
    out.push(f)
  }
  return out
}

/** After a successful job no clip is kept as a backup outside AddOns: the pack can be downloaded again. */
async function dropOutsideBackups(game: GameInstall): Promise<void> {
  const work = outsideWorkDir(game)
  try {
    if (!(await exists(work))) return
    // Linked, the folders lead somewhere the manager may not delete.
    await checkOutside(game, [])
    if (await isLinked(path.join(work, 'backup'))) return
    await fs.promises.rm(path.join(work, 'backup'), { recursive: true, force: true, maxRetries: 3, retryDelay: 150 })
    await tidyOutside(game)
  } catch (err) {
    log('Could not remove old audio backups:', err)
  }
}

/**
 * After a successful job: the backups of every other product on this game are deleted, so the
 * backup that stays is the one of the job just done (kept until the next successful job). An
 * uninstalled 1.4 GB pack does not sit in the backup folder forever.
 */
export async function pruneBackups(game: GameInstall, keepProductId: string): Promise<void> {
  await dropOutsideBackups(game)
  const backups = path.join(workDir(game), 'backup')
  try {
    if (await isLinked(backups)) return
    const keep = path.resolve(backupDirFor(game, keepProductId))
    const remove = (p: string): Promise<void> => fs.promises.rm(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 })
    for (const entry of await fs.promises.readdir(backups, { withFileTypes: true })) {
      const p = path.join(backups, entry.name)
      if (entry.name === 'community' && entry.isDirectory()) {
        for (const child of await fs.promises.readdir(p)) {
          if (path.resolve(p, child) !== keep) await remove(path.join(p, child))
        }
        await fs.promises.rmdir(p).catch(() => undefined)
      } else if (path.resolve(p) !== keep) {
        await remove(p)
      }
    }
  } catch (err) {
    if (errorCode(err) !== 'ENOENT') log('Could not remove old backups:', err)
  }
}

function listNames(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** The done message's note on the old folders a job moved to the backup; empty when there were none. */
export function staleNote(stale: string[]): string {
  return stale.length > 0 ? `Removed the old ${listNames(stale)} folder${stale.length > 1 ? 's' : ''}. ` : ''
}

async function fileSize(p: string): Promise<number> {
  try {
    return (await fs.promises.stat(p)).size
  } catch {
    return 0
  }
}

export async function installProduct(
  game: GameInstall,
  product: Product,
  release: ReleaseInfo,
  ctx: JobContext
): Promise<JobResult> {
  const ops: FsOps = { ...defaultOps, ...ctx.ops }
  const rep = reporter(game, product, ctx, 'install', release.version)
  const allowed = allowedFolders(product)
  const addOns = game.addOnsPath
  const stagingJob = path.join(workDir(game), 'staging', ctx.jobId.replace(/[^\w.-]/g, '_'))
  // Keyed by game too: the same pack going to two games must not share one .part.
  const baseName = `${game.id}-${product.id}-${release.version}`.replace(/[^\w.-]/g, '_')
  const zip = zipPathFor(ctx.downloadsPath, baseName)

  rep.set(0, release.assetSize, 0)
  throwIfAborted(ctx.signal)
  if (product.kind === 'community') {
    // Stricter than the official packs: a checksum is required, and the only folder is the pack's own.
    if (!release.digest || !/^sha256:[0-9a-f]{64}$/i.test(release.digest)) {
      throw new PlainError(t('install.communityNoChecksum'))
    }
    const only = product.folders?.[0]
    if (product.folders?.length !== 1 || !only || !only.startsWith('SpokenCommunity_') || SPOKEN_FOLDERS.includes(only)) {
      throw new PlainError(t('install.communityBadName'))
    }
  }
  await checkWritable(game)
  await refuseUnresolved(game, ops)

  // Free space: the zip on the downloads drive; twice its size on the game drive (extracted copy and the move).
  const have = Math.max(await fileSize(zip), await fileSize(`${zip}.part`))
  const zipNeed = Math.max(0, release.assetSize - have)
  await fs.promises.mkdir(ctx.downloadsPath, { recursive: true })
  if ((await volumeOf(ctx.downloadsPath)) === (await volumeOf(addOns))) {
    await ensureFreeSpace(addOns, 2 * release.assetSize + zipNeed, `${product.title} (${formatBytes(release.assetSize)})`)
  } else {
    await ensureFreeSpace(addOns, 2 * release.assetSize, `${product.title} (${formatBytes(release.assetSize)})`)
    await ensureFreeSpace(ctx.downloadsPath, zipNeed, 'the download')
  }

  rep.send('downloading')
  const download = (url: string): ReturnType<typeof downloadAsset> => downloadAsset({
    url,
    dir: ctx.downloadsPath,
    baseName,
    expectedSize: release.assetSize,
    ...(release.digest ? { digest: release.digest } : {}),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
    ...(ctx.userAgent ? { userAgent: ctx.userAgent } : {}),
    ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
    ...(ctx.attempts ? { attempts: ctx.attempts } : {}),
    ...(ctx.backoffMs !== undefined ? { backoffMs: ctx.backoffMs } : {}),
    onProgress: (received, total, bps) => {
      rep.set(received, total, bps)
      rep.send('downloading')
    },
    onVerify: () => rep.send('verifying', 'Checking the download')
  })
  const downloaded = await download(release.assetUrl).catch((err: unknown) => {
    // Only PlainError means the source failed; a cancel or a full disk would fail the same way from the other source.
    if (!release.fallbackUrl || !(err instanceof PlainError)) throw err
    log(`${release.assetUrl} failed, trying ${release.fallbackUrl}: ${err.message}`)
    return download(release.fallbackUrl)
  })

  try {
    throwIfAborted(ctx.signal)
    rep.set(0, release.assetSize, 0)
    rep.send('extracting')
    await fs.promises.rm(stagingJob, { recursive: true, force: true })
    const total = await scanZip(downloaded.file, product.kind === 'community' ? COMMUNITY_LIMITS : OFFICIAL_LIMITS)
    // What the unpacked copy needs, with the zip's own size as margin (they may share a drive).
    await ensureFreeSpace(addOns, total.bytes + release.assetSize, `${product.title} (${formatBytes(total.bytes)} unpacked)`)
    let lastSent = 0
    await extractZip(downloaded.file, stagingJob, allowed, ctx.signal, (done) => {
      rep.set(done, release.assetSize, 0)
      const now = Date.now()
      if (now - lastSent > 100) {
        lastSent = now
        rep.send('extracting')
      }
    })
    const folders = await verifyStaged(product, stagingJob)

    // Look at every target before changing any.
    for (const folder of folders) {
      const target = path.join(addOns, folder)
      if (await isLinked(target)) throw new PlainError(`${folder}: ${linkedMessage()}`)
      if ((await exists(target)) && !(await fs.promises.stat(target)).isDirectory()) {
        throw new PlainError(t('install.fileNotFolder', { folder }))
      }
    }

    const stale = await staleFolders(game, product, ctx.dataPath, folders)
    // The zip's own clips go into AddOns; older ones left outside it would play in their place.
    const outside = product.kind === 'voices' ? await outsideFolders(game, [...folders, ...stale]) : []

    rep.set(release.assetSize, release.assetSize, 0)
    rep.send('installing')
    const { created } = await applyChanges(
      game,
      product.id,
      [...folders.map((folder) => ({ folder, staged: path.join(stagingJob, folder) })), ...stale.map((folder) => ({ folder })), ...outside.map((folder) => ({ folder, outside: true }))],
      ops,
      ctx.signal
    )

    updateState(ctx.dataPath, (s) =>
      setRecord(s, game.id, product.id, {
        version: release.version,
        folders,
        installedAt: new Date().toISOString(),
        tag: release.tag,
        // A repair puts back the same version, so it stays pinned if it was.
        pinned: ctx.pinned || (ctx.repair && getRecord(s, game.id, product.id)?.pinned) || undefined
      })
    )
    log(`Installed ${product.id} ${release.version} on ${game.label} (${folders.join(', ')}).`)
    if (stale.length > 0) log(`Moved old folders of ${product.id} to the backup: ${stale.join(', ')}.`)

    if (!ctx.keepDownloads) await fs.promises.rm(downloaded.file, { force: true }).catch(() => undefined)
    const running = await (ctx.isRunning ?? (() => isGameRunning(game.flavor)))()
    await pruneBackups(game, product.id)
    const note = (ctx.repair ? 'Repaired. ' : '') + staleNote(stale)
    const message = note + doneMessage(running, created.length > 0, false)
    rep.send('done', message)
    return { version: release.version, folders, removed: stale, gameRunning: running, message }
  } finally {
    await fs.promises.rm(stagingJob, { recursive: true, force: true }).catch(() => undefined)
    await fs.promises.rmdir(path.join(workDir(game), 'staging')).catch(() => undefined)
  }
}

// ---------------------------------------------------------------- uninstall

/** Removes the folders the manager installed for a product (or the product's own names when there is no record). */
export async function uninstallProduct(game: GameInstall, product: Product, ctx: JobContext): Promise<JobResult> {
  const ops: FsOps = { ...defaultOps, ...ctx.ops }
  const rep = reporter(game, product, ctx, 'uninstall')
  const allowed = allowedFolders(product)
  const record = getRecord(loadState(ctx.dataPath), game.id, product.id)
  const wanted = (record?.folders ?? allowed).filter((f) => allowed.includes(f))

  throwIfAborted(ctx.signal)
  await checkWritable(game)
  await refuseUnresolved(game, ops)

  const present: string[] = []
  for (const folder of wanted) {
    const target = path.join(game.addOnsPath, folder)
    if (!(await exists(target))) continue
    if (await isLinked(target)) throw new PlainError(`${folder}: ${linkedMessage()}`)
    if (!(await fs.promises.stat(target)).isDirectory()) continue
    present.push(folder)
  }
  const outside = product.kind === 'voices' ? await outsideFolders(game, wanted) : []

  rep.send('installing', 'Removing')
  if (present.length + outside.length > 0) {
    await applyChanges(
      game,
      product.id,
      [...present.map((folder) => ({ folder })), ...outside.map((folder) => ({ folder, outside: true }))],
      ops,
      ctx.signal
    )
  }
  updateState(ctx.dataPath, (s) => removeRecord(s, game.id, product.id))
  if (present.length + outside.length > 0) await pruneBackups(game, product.id)
  log(`Removed ${product.id} from ${game.label} (${present.join(', ') || 'nothing on disk'}).`)

  const running = await (ctx.isRunning ?? (() => isGameRunning(game.flavor)))()
  const message = present.length === 0 ? 'Nothing to remove: its folders are not there.' : doneMessage(running, false, true)
  rep.send('done', message)
  return { folders: present, removed: present, gameRunning: running, message }
}
