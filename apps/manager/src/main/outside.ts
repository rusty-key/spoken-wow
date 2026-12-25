// A pack's audio outside AddOns: `<game>/Sound/Spoken/<pack>/`, the place addons/Spoken/SoundUtils.lua plays from.
// The game looks through every file in AddOns on each /reload, and freezes for seconds with a few packs there.
import fs from 'node:fs'
import path from 'node:path'
import type { GameInstall } from '../shared/types'
import { PlainError } from './errors'
import { canWrite, findEntrySync, isLinked, linkedMessage } from './guard'
import { t } from './i18n'
import { AUDIO, listLocal, type LocalFile } from './packs-plan'

export const WORK_DIR = '.spoken-manager'

export const isAudio = (p: string): boolean => AUDIO.test(p)

function soundDir(game: GameInstall): string {
  return path.join(game.root, findEntrySync(game.root, 'Sound') ?? 'Sound')
}

export function outsideRoot(game: GameInstall): string {
  const sound = soundDir(game)
  return path.join(sound, findEntrySync(sound, 'Spoken') ?? 'Spoken')
}

/** Clips are staged and backed up here and not in AddOns, where a leftover would bring the freeze back. */
export function outsideWorkDir(game: GameInstall): string {
  return path.join(outsideRoot(game), WORK_DIR)
}

/** The first link on the way to the packs' audio, or null: what is behind one is not the manager's to change. */
export async function linkedOutside(game: GameInstall, folders: string[] = []): Promise<string | null> {
  const root = outsideRoot(game)
  for (const p of [soundDir(game), root, outsideWorkDir(game), ...folders.map((f) => path.join(root, f))]) if (await isLinked(p)) return p
  return null
}

export async function packLinked(game: GameInstall, folder: string): Promise<boolean> {
  return (await isLinked(path.join(game.addOnsPath, folder))) || (await isLinked(path.join(outsideRoot(game), folder)))
}

export async function checkOutside(game: GameInstall, folders: string[]): Promise<void> {
  const root = outsideRoot(game)
  const link = await linkedOutside(game, folders)
  if (link) throw new PlainError(`${path.relative(game.root, link)}: ${linkedMessage()}`)
  if (!(await canWrite(root))) throw new PlainError(t('install.notWritable', { path: root }))
}

/** Those of `folders` that have audio outside AddOns. Throws where a link leads to one, or it cannot be written. */
export async function outsideFolders(game: GameInstall, folders: string[]): Promise<string[]> {
  const root = outsideRoot(game)
  const there = folders.filter((f) => fs.lstatSync(path.join(root, f), { throwIfNoEntry: false }))
  if (there.length > 0) await checkOutside(game, there)
  return there
}

export async function outsideRemovals(game: GameInstall, folders: string[]): Promise<{ folder: string; outside: true }[]> {
  return (await outsideFolders(game, folders)).map((folder) => ({ folder, outside: true }))
}

/**
 * Removes the working folders outside AddOns once they are empty, which is all rmdir takes. Except on Windows, where it
 * takes a junction whatever that leads to, so a player's own link there is left alone.
 */
export async function tidyOutside(game: GameInstall): Promise<void> {
  if (await linkedOutside(game)) return
  const work = outsideWorkDir(game)
  for (const dir of [path.join(work, 'staging'), path.join(work, 'blobs'), work, outsideRoot(game)]) {
    await fs.promises.rmdir(dir).catch(() => undefined)
  }
}

async function hasAudio(dir: string): Promise<boolean> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])
  if (entries.some((e) => e.isFile() && isAudio(e.name))) return true
  for (const e of entries) if (e.isDirectory() && (await hasAudio(path.join(dir, e.name)))) return true
  return false
}

/** Those of `folders` whose clips are in AddOns; a developer's link is not counted, as it is never moved. */
export async function foldersWithAudioInAddOns(game: GameInstall, folders: string[]): Promise<string[]> {
  const out: string[] = []
  for (const f of folders) {
    const dir = path.join(game.addOnsPath, f)
    if (!(await isLinked(dir)) && (await hasAudio(dir))) out.push(f)
  }
  return out
}

/** Made once per pack: finding Sound/Spoken reads two folders, and a pack has thousands of clips. */
export function placesOf(game: GameInstall, packId: string, outside: boolean): (relPath: string) => string {
  const inside = path.join(game.addOnsPath, packId)
  const clips = outside ? path.join(outsideRoot(game), packId) : inside
  return (relPath) => path.join(isAudio(relPath) ? clips : inside, ...relPath.split('/'))
}

/**
 * A pack with any clip in AddOns is read from there alone: the manager leaves none, so another addon manager has
 * replaced the pack, and the clips outside belong to the old one.
 */
export async function packFiles(game: GameInstall, packId: string): Promise<Map<string, LocalFile & { file: string }>> {
  const out = new Map<string, LocalFile & { file: string }>()
  const outside = placesOf(game, packId, true)
  const inside = placesOf(game, packId, false)
  for (const [p, l] of await listLocal(path.join(game.addOnsPath, packId))) out.set(p, { ...l, file: inside(p) })
  if ([...out.keys()].some(isAudio)) return out
  for (const [p, l] of await listLocal(path.join(outsideRoot(game), packId))) if (isAudio(p)) out.set(p, { ...l, file: outside(p) })
  return out
}
