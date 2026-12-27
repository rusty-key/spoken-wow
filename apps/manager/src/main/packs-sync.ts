// Installs, updates and repairs voice packs from the manager channel: download the blobs an
// installed folder lacks, build the new folder in staging from hard links (the unchanged files of
// the installed folder and the new blobs), and swap it in with install.ts's journaled folder swap.
// Spec: docs/superpowers/specs/2026-10-18-manager-delta-packs-design.md
import fs from 'node:fs'
import path from 'node:path'
import { channelTag } from '../shared/channel'
import { VOICE_FILES, type GameInstall, type JobPhase, type Product } from '../shared/types'
import { downloadAsset, sha256OfFile } from './download'
import { PlainError, formatBytes, isAbortError, throwIfAborted } from './errors'
import { ensureFreeSpace, isGameRunning, isLinked, linkedMessage } from './guard'
import { applyChanges, backupDirFor, checkWritable, defaultOps, doneMessage, pruneBackups, refuseUnresolved, staleFolders, staleNote, workDir, type Change, type FsOps, type JobContext, type JobResult } from './install'
import { checkOutside, isAudio, outsideFolders, outsideRemovals, outsideRoot, outsideWorkDir, packFiles, placesOf, tidyOutside } from './outside'
import { newestRev } from './packs-catalog'
import { planPack } from './packs-plan'
import type { ChannelFile, ChannelManifest } from './packs-remote'
import { savePackState, loadPackState, type PackFileState } from './packs-state'
import { log, setRecord, updateState } from './state'
import { t } from './i18n'

export interface SyncInput {
  product: Product
  /** One per folder of the product, in the product's folder order. */
  manifests: ChannelManifest[]
  /** The channel's base URL, ending in `/`. */
  baseUrl: string
  /** Hash every file, whatever the state says. */
  repair?: boolean
  /** Keep the clips outside AddOns; when not, clips found there move back in. */
  outside?: boolean
  /** Replaces `fs.promises.link` (tests). */
  link?: (from: string, to: string) => Promise<void>
}

// Clips are small, so the round trips and not the line set the speed: too few at once caps a fast connection.
const PARALLEL = 64
// Large clips stop at fewer. On a slow line, more of them would share it so thinly that one could get nothing until
// the download's stall limit cuts it off.
const MIN_PARALLEL = 12
const MAX_BYTES_AT_ONCE = 4 * 1024 * 1024
const STAGE_PARALLEL = 16
const MARGIN = 64 * 1024 * 1024

export function blobDir(game: GameInstall, outside = false): string {
  return path.join(outside ? outsideWorkDir(game) : workDir(game), 'blobs')
}

type Link = (from: string, to: string) => Promise<void>
const hardLink: Link = (from, to) => fs.promises.link(from, to)

function stagingDirs(game: GameInstall, jobId: string): { inside: string; outside: string } {
  const job = jobId.replace(/[^\w.-]/g, '_')
  return { inside: path.join(workDir(game), 'staging', job), outside: path.join(outsideWorkDir(game), 'staging', job) }
}

async function dropStaging(game: GameInstall, jobId: string): Promise<void> {
  const dirs = stagingDirs(game, jobId)
  for (const dir of [dirs.inside, dirs.outside]) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  await fs.promises.rmdir(path.dirname(dirs.inside)).catch(() => undefined)
  await tidyOutside(game)
}

/** Hard links to `from`, or copies where the drive has none; returns the swap. */
async function stagePack(
  game: GameInstall,
  packId: string,
  files: { path: string; from: string }[],
  outside: boolean,
  dirs: { inside: string; outside: string },
  link: Link,
  signal?: AbortSignal,
  onStaged?: () => void
): Promise<Change[]> {
  const inside = path.join(dirs.inside, packId)
  const out = path.join(dirs.outside, packId)
  await fs.promises.mkdir(inside, { recursive: true })
  const made = new Map<string, Promise<unknown>>()
  await eachLimit(
    files,
    STAGE_PARALLEL,
    async (f) => {
      throwIfAborted(signal)
      const to = path.join(outside && isAudio(f.path) ? out : inside, ...segments(f.path))
      const dir = path.dirname(to)
      if (!made.has(dir)) made.set(dir, fs.promises.mkdir(dir, { recursive: true }))
      await made.get(dir)
      try {
        await link(f.from, to)
      } catch {
        await fs.promises.copyFile(f.from, to)
      }
      onStaged?.()
    },
    () => undefined
  )
  const changes: Change[] = [{ folder: packId, staged: inside }]
  if (outside && files.some((f) => isAudio(f.path))) changes.push({ folder: packId, outside: true, staged: out })
  else changes.push(...(await outsideRemovals(game, [packId])))
  return changes
}

const segments = (p: string): string[] => p.split('/')

/**
 * Runs `fn` over `items` in order, starting the next one while `hasRoom` allows it beside the `running` ones. The first
 * failure calls `onFail` and stops new work; everything running is waited for before that error is thrown, so nothing
 * runs on after this returns.
 */
function eachWhile<T>(items: T[], hasRoom: (item: T, running: number) => boolean, fn: (item: T) => Promise<void>, onFail: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let next = 0
    let running = 0
    let failure: { err: unknown } | null = null
    const run = async (item: T): Promise<void> => {
      try {
        await fn(item)
      } catch (err) {
        if (!failure) {
          failure = { err }
          onFail()
        }
      }
      running--
      pump()
    }
    const pump = (): void => {
      while (!failure && next < items.length && (running === 0 || hasRoom(items[next]!, running))) {
        running++
        void run(items[next++]!)
      }
      if (running > 0) return
      if (failure) reject(failure.err)
      else resolve()
    }
    pump()
  })
}

const eachLimit = <T>(items: T[], limit: number, fn: (item: T) => Promise<void>, onFail: () => void): Promise<void> =>
  eachWhile(items, (_, running) => running < limit, fn, onFail)

export async function syncPacks(game: GameInstall, input: SyncInput, ctx: JobContext): Promise<JobResult> {
  const { product, manifests } = input
  const ops: FsOps = { ...defaultOps, ...ctx.ops }
  const link = input.link ?? hardLink
  const outside = input.outside === true
  const revs = manifests.map((m) => m.rev)
  const shown = revs.length > 0 ? newestRev(revs) : ''
  const emit = (phase: JobPhase, received: number, total: number, bytesPerSecond = 0, message?: string): void =>
    ctx.emit({ jobId: ctx.jobId, gameId: game.id, productId: product.id, action: input.repair ? 'repair' : 'install', phase, received, total, bytesPerSecond, version: shown, ...(message ? { message } : {}) })

  throwIfAborted(ctx.signal)
  await checkWritable(game)
  await refuseUnresolved(game, ops)

  const folders = manifests.map((m) => m.packId)
  if (outside) await checkOutside(game, folders)
  else await outsideFolders(game, folders)
  // Every folder is planned before anything is downloaded.
  emit('verifying', 0, 0, 0, 'Checking your files')
  const plans: { manifest: ChannelManifest; plan: ChannelFile[]; local: Awaited<ReturnType<typeof packFiles>> }[] = []
  for (const manifest of manifests) {
    const target = path.join(game.addOnsPath, manifest.packId)
    if (await isLinked(target)) throw new PlainError(`${manifest.packId}: ${linkedMessage()}`)
    const local = await packFiles(game, manifest.packId)
    const plan = await planPack(manifest, loadPackState(game, manifest.packId), local, (p) => sha256OfFile(local.get(p)!.file, ctx.signal), !input.repair)
    plans.push({ manifest, plan, local })
  }

  const blobs = blobDir(game, outside)
  await fs.promises.mkdir(blobs, { recursive: true })
  const wanted = new Map<string, number>()
  for (const { plan } of plans) for (const f of plan) wanted.set(f.sha256, f.size)
  // A blob kept from an interrupted job is whole: it was renamed into place only after its hash checked out.
  const missing: [string, number][] = []
  for (const [sha, size] of wanted) {
    const file = path.join(blobs, sha)
    const have = await fs.promises.stat(file).then((st) => st.size, () => -1)
    // Size alone is not proof: a rename that was never flushed can leave the right size with the wrong bytes.
    if (have === size && (await sha256OfFile(file, ctx.signal).catch((err: unknown) => {
      if (isAbortError(err)) throw err
      return ''
    })) === sha) continue
    if (have >= 0) await fs.promises.rm(file, { force: true })
    missing.push([sha, size])
  }
  const total = missing.reduce((n, [, size]) => n + size, 0)
  await ensureFreeSpace(blobs, total + MARGIN, `${product.title} (${formatBytes(total)})`)

  let received = 0
  let lastSent = 0
  const started = Date.now()
  emit('downloading', 0, total)
  // The workers run under their own signal, so a failed blob stops the others before the job reports its error.
  const stop = new AbortController()
  const signal = ctx.signal ? AbortSignal.any([ctx.signal, stop.signal]) : stop.signal
  let bytesAtOnce = 0
  await eachWhile(
    missing,
    ([, size], running) => running < MIN_PARALLEL || (running < PARALLEL && bytesAtOnce + size <= MAX_BYTES_AT_ONCE),
    async ([sha, size]) => {
      bytesAtOnce += size
      // Progress comes per blob as bytes so far, which drops back when an attempt starts again.
      let mine = 0
      await downloadAsset({
        url: `${input.baseUrl}blobs/${sha}`,
        dir: blobs,
        baseName: sha,
        ext: '',
        source: 'the voice pack server',
        expectedSize: size,
        digest: `sha256:${sha}`,
        signal,
        ...(ctx.userAgent ? { userAgent: ctx.userAgent } : {}),
        ...(ctx.fetchImpl ? { fetchImpl: ctx.fetchImpl } : {}),
        ...(ctx.attempts ? { attempts: ctx.attempts } : {}),
        ...(ctx.backoffMs !== undefined ? { backoffMs: ctx.backoffMs } : {}),
        onProgress: (got) => {
          if (signal.aborted) return
          received += got - mine
          mine = got
          const now = Date.now()
          if (now - lastSent > 100) {
            lastSent = now
            emit('downloading', received, total, received / Math.max(1, (now - started) / 1000))
          }
        }
      }).catch((err: unknown) => {
        received -= mine
        if (!isAbortError(err)) log(`Blob ${sha} failed:`, err)
        throw err
      }).finally(() => {
        bytesAtOnce -= size
      })
    },
    () => stop.abort()
  )

  const staging = stagingDirs(game, ctx.jobId)
  try {
    emit('extracting', total, total)
    await dropStaging(game, ctx.jobId)
    const changes: Change[] = []
    for (const { manifest, plan, local } of plans) {
      const fetched = new Set(plan.map((f) => f.path))
      const files = manifest.files.map((f) => ({ path: f.path, from: fetched.has(f.path) ? path.join(blobs, f.sha256) : local.get(f.path)!.file }))
      changes.push(...(await stagePack(game, manifest.packId, files, outside, staging, link, ctx.signal)))
    }

    // Folders an earlier install of this product recorded (a GitHub zip's other names) go to the backup with the swap.
    const stale = await staleFolders(game, product, ctx.dataPath, folders)
    emit('installing', total, total)
    const { created } = await applyChanges(
      game,
      product.id,
      [...changes, ...stale.map((folder) => ({ folder })), ...(await outsideRemovals(game, stale))],
      ops,
      ctx.signal
    )

    // The new folders are live: from here nothing fails the job. A file that cannot be read now is left out of
    // the state, and the next sync hashes it.
    for (const { manifest } of plans) {
      const files: Record<string, PackFileState> = {}
      const placeOf = placesOf(game, manifest.packId, outside)
      await eachLimit(
        manifest.files,
        STAGE_PARALLEL,
        async (f) => {
          try {
            const st = await fs.promises.stat(placeOf(f.path))
            files[f.path] = { sha256: f.sha256, size: st.size, mtimeMs: st.mtimeMs }
          } catch (err) {
            log(`Could not record ${manifest.packId}/${f.path}:`, err)
          }
        },
        () => undefined
      )
      try {
        savePackState(game, { packId: manifest.packId, rev: manifest.rev, files })
      } catch (err) {
        log(`Could not save the state of ${manifest.packId}:`, err)
      }
    }
    updateState(ctx.dataPath, (s) => setRecord(s, game.id, product.id, { version: shown, folders, installedAt: new Date().toISOString(), tag: channelTag(revs) }))
    for (const sha of wanted.keys()) await fs.promises.rm(path.join(blobs, sha), { force: true }).catch(() => undefined)
    log(`Synced ${product.id} on ${game.label}: ${wanted.size} files fetched (${formatBytes(total)}), revs ${revs.join(', ')}.`)
    if (stale.length > 0) log(`Moved old folders of ${product.id} to the backup: ${stale.join(', ')}.`)

    const running = await (ctx.isRunning ?? (() => isGameRunning(game.flavor)))()
    // A channel pack can always be fetched again, and the kept backup shares hard links with the live files, which a
    // playing game can hold open on Windows. Removing it now leaves the next run nothing to delete; a failure is fine.
    await ops.rm(backupDirFor(game, product.id)).catch(() => undefined)
    await pruneBackups(game, product.id)
    const message = (input.repair ? 'Repaired. ' : '') + staleNote(stale) + doneMessage(running, created.length > 0, false, outside)
    emit('done', total, total, 0, message)
    return { version: shown, folders, removed: stale, gameRunning: running, message }
  } finally {
    await dropStaging(game, ctx.jobId)
  }
}

/**
 * Moves the clips of installed packs out of AddOns, or back in, downloading nothing. All packs move in one swap, so a
 * failure or a cancel leaves every one where it was. False when there was nothing to move.
 */
export async function moveVoiceFiles(game: GameInstall, input: { folders: string[]; outside: boolean; link?: Link }, ctx: JobContext): Promise<boolean> {
  const ops: FsOps = { ...defaultOps, ...ctx.ops }
  const link = input.link ?? hardLink
  let staged = 0
  let total = 0
  let lastSent = 0
  const report = (): void => {
    lastSent = Date.now()
    ctx.emit({ jobId: ctx.jobId, gameId: game.id, productId: VOICE_FILES, action: 'move', phase: 'installing', received: staged, total, unit: 'files', bytesPerSecond: 0 })
  }

  report()
  throwIfAborted(ctx.signal)
  await checkWritable(game)
  await refuseUnresolved(game, ops)
  if (input.outside) await checkOutside(game, input.folders)
  // An old copy left there by a pack another addon manager has replaced goes too, so none is left with the switch off.
  const leftovers = input.outside ? [] : await outsideFolders(game, input.folders)

  const packs: { folder: string; files: { path: string; from: string }[] }[] = []
  let bytes = 0
  /** A file that changes sides, which may be to another drive. */
  let crossing: string | undefined
  for (const folder of input.folders) {
    throwIfAborted(ctx.signal)
    // A developer's link in a pack's place: it is not the manager's to move, and must not stop the others.
    if (await isLinked(path.join(game.addOnsPath, folder))) continue
    const local = [...(await packFiles(game, folder))]
    const placeOf = placesOf(game, folder, input.outside)
    if (local.length === 0 || (!leftovers.includes(folder) && local.every(([p, l]) => l.file === placeOf(p)))) continue
    crossing ??= local.find(([p, l]) => l.file !== placeOf(p))?.[1].file
    packs.push({ folder, files: local.map(([p, l]) => ({ path: p, from: l.file })) })
    bytes += local.reduce((n, [, l]) => n + l.size, 0)
    total += local.length
  }

  const staging = stagingDirs(game, ctx.jobId)
  try {
    await dropStaging(game, ctx.jobId)
    if (packs.length > 0) {
      // A drive without hard links (exFAT), or AddOns on another drive, gets a second copy of every clip until the old
      // one is removed. Only a clip that changes sides shows it: the other files stay on their drive.
      const to = input.outside ? staging.outside : staging.inside
      const probe = path.join(to, 'probe')
      await fs.promises.mkdir(to, { recursive: true })
      const links = await link(crossing ?? packs[0]!.files[0]!.from, probe).then(() => true, () => false)
      await fs.promises.rm(probe, { force: true })
      if (!links) await ensureFreeSpace(input.outside ? game.root : game.addOnsPath, bytes + MARGIN, formatBytes(bytes))
      report()
      const onStaged = (): void => {
        staged++
        if (staged === total || Date.now() - lastSent > 100) report()
      }
      const changes: Change[] = []
      for (const { folder, files } of packs) changes.push(...(await stagePack(game, folder, files, input.outside, staging, link, ctx.signal, onStaged)))
      await applyChanges(game, VOICE_FILES, changes, ops, ctx.signal)
      await ops.rm(backupDirFor(game, VOICE_FILES)).catch(() => undefined)
      await pruneBackups(game, VOICE_FILES)
    }
    log(`Moved the voice files of ${packs.map((p) => p.folder).join(', ') || 'no pack'} on ${game.label} ${input.outside ? `to ${outsideRoot(game)}` : 'into AddOns'}.`)
    return packs.length > 0
  } finally {
    await dropStaging(game, ctx.jobId)
  }
}
