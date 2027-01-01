import fs from 'node:fs/promises'
import path from 'node:path'
import { newestBroadcastByBuild, parseBroadcastCache, type BroadcastCache } from '@site-broadcast-cache'
import { BASE_LANGUAGE, LANGUAGES } from '../shared/products'
import type { GameInstall } from '../shared/types'
import { findEntrySync, isLinked } from './guard'
import type { LocalFile } from './packs-plan'

const CACHE_FILE = /^DBCache\.bin(?:\d+\.tmp)?$/i
const CLIENT_LOCALES = [...LANGUAGES.map(({ code }) => code), 'enGB']

async function subdirectory(parent: string, name: string): Promise<string | null> {
  const entry = findEntrySync(parent, name)
  if (!entry) return null
  const dir = path.join(parent, entry)
  return await isLinked(dir) ? null : dir
}

async function readCaches(dir: string, seen: Record<string, LocalFile>, signal?: AbortSignal) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
  const files: { file: string; stamp: LocalFile }[] = []
  const stamps: Record<string, LocalFile> = {}
  for (const entry of entries) {
    if (!entry.isFile() || !CACHE_FILE.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    const st = await fs.lstat(file).catch(() => null)
    if (!st?.isFile()) continue
    const stamp = { size: st.size, mtimeMs: st.mtimeMs }
    const before = seen[file]
    if (before?.size === stamp.size && before.mtimeMs === stamp.mtimeMs) stamps[file] = before
    else files.push({ file, stamp })
  }
  const caches: BroadcastCache[] = []
  files.sort((a, b) => a.stamp.mtimeMs - b.stamp.mtimeMs || a.file.localeCompare(b.file))
  for (const { file, stamp } of files) {
    signal?.throwIfAborted()
    try {
      const cache = parseBroadcastCache(await fs.readFile(file, { signal }))
      if (cache.build > 0) {
        caches.push(cache)
        stamps[file] = stamp
      }
    } catch {
      signal?.throwIfAborted()
      // WoW can remove a session file or leave a partial header while it is writing.
    }
  }
  return { stamps, byBuild: newestBroadcastByBuild(caches) }
}

export async function* broadcastChanges(games: readonly GameInstall[], seen: Record<string, LocalFile>, signal?: AbortSignal) {
  for (const install of games) {
    const cache = await subdirectory(install.root, 'Cache')
    const adb = cache && await subdirectory(cache, 'ADB')
    if (!adb) continue
    const game = install.flavor === 'retail' ? 'retail' : 'classic'
    for (const locale of CLIENT_LOCALES) {
      const dir = await subdirectory(adb, locale)
      if (!dir) continue
      const lang = locale === 'enGB' ? BASE_LANGUAGE : locale
      yield { game, lang, ...await readCaches(dir, seen, signal) }
    }
  }
}
