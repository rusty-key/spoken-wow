// Which of a manifest's files an installed folder already holds, and so which to download.
import fs from 'node:fs'
import path from 'node:path'
import type { LineChanges } from '../shared/types'
import type { ChannelFile, ChannelManifest } from './packs-remote'
import type { PackState } from './packs-state'
import { packScanner } from './pack-scanner'

export interface LocalFile {
  size: number
  mtimeMs: number
}

/** Every regular file under `dir` by its `/` path; links and other entries are skipped. Empty when `dir` is missing. */
export async function listLocal(dir: string): Promise<Map<string, LocalFile>> {
  if (packScanner) {
    try {
      return new Map(JSON.parse(await packScanner.listLocal(dir)) as [string, LocalFile][])
    } catch {
      // Preserve Node's filesystem and path handling if the native scan fails.
    }
  }
  return listLocalNode(dir)
}

export async function listLocalNode(dir: string): Promise<Map<string, LocalFile>> {
  const out = new Map<string, LocalFile>()
  const walk = async (rel: string): Promise<void> => {
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(path.join(dir, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) await walk(p)
      else if (e.isFile()) {
        const st = await fs.promises.stat(path.join(dir, p))
        out.set(p, { size: st.size, mtimeMs: st.mtimeMs })
      }
    }
  }
  await walk('')
  return out
}

/** Bytes to download: one clip used at two paths is counted once. */
function sizeOf(fetch: ChannelFile[]): { bytes: number; files: number } {
  const blobs = new Map<string, number>()
  for (const f of fetch) blobs.set(f.sha256, f.size)
  return { bytes: [...blobs.values()].reduce((a, b) => a + b, 0), files: fetch.length }
}

/**
 * The files to download. A file whose size and mtime are what the state recorded is trusted to hold the recorded hash.
 * Any other file of the right size is hashed: all of them for a folder with no state (installed by
 * another client) and for a repair (`trustState` false).
 */
export async function planPack(
  manifest: ChannelManifest,
  state: PackState | null,
  local: Map<string, LocalFile>,
  hash: (relPath: string) => Promise<string>,
  trustState = true
): Promise<ChannelFile[]> {
  const fetch: ChannelFile[] = []
  for (const f of manifest.files) {
    const l = local.get(f.path)
    if (!l || l.size !== f.size) {
      fetch.push(f)
      continue
    }
    const s = trustState ? state?.files[f.path] : undefined
    const sha = s && s.size === l.size && s.mtimeMs === l.mtimeMs ? s.sha256 : await hash(f.path)
    if (sha !== f.sha256) fetch.push(f)
  }
  return fetch
}

/** What an update would download, judged from the state alone, for the Update button's label. */
export function estimatePack(manifest: ChannelManifest, state: PackState | null): { bytes: number; files: number } {
  return sizeOf(manifest.files.filter((f) => state?.files[f.path]?.sha256 !== f.sha256))
}

const AUDIO = /\.(mp3|ogg)$/i
const PIECE = /^(.+)\/\d{2,}\.(mp3|ogg)$/i
const FIRST_PIECE = /^(.+)\/01\.(mp3|ogg)$/i

/** Each voiced line's clips as one text: whole or cut into sentence pieces (<line>/01.ogg), a line is one entry. */
function linesOf(files: [path: string, sha256: string][]): Map<string, string> {
  const audio = files.filter(([p]) => AUDIO.test(p))
  // Ids are never zero-padded, so only a folder holding 01 is cut into pieces; Sounds/14.ogg is a whole line.
  const cut = new Set(audio.map(([p]) => FIRST_PIECE.exec(p)?.[1]))
  const clips = new Map<string, string[]>()
  for (const [p, sha] of audio) {
    const piece = PIECE.exec(p)
    const line = piece && cut.has(piece[1]) ? piece[1]! : p.replace(AUDIO, '')
    const list = clips.get(line)
    if (list) list.push(`${p}:${sha}`)
    else clips.set(line, [`${p}:${sha}`])
  }
  return new Map([...clips].map(([line, c]) => [line, c.sort().join('\n')]))
}

// Statuses are asked for often and the manifest and state are memoized, so a large pack is compared once per pair.
const compared = new WeakMap<ChannelManifest, WeakMap<PackState, LineChanges>>()

/** The voiced lines an update adds, changes and removes, judged from the state alone. */
export function lineChanges(manifest: ChannelManifest, state: PackState): LineChanges {
  const known = compared.get(manifest)?.get(state)
  if (known) return known
  const next = linesOf(manifest.files.map((f) => [f.path, f.sha256]))
  const had = linesOf(Object.entries(state.files).map(([p, f]) => [p, f.sha256]))
  const out = { added: 0, updated: 0, removed: 0 }
  for (const [line, clips] of next) {
    const old = had.get(line)
    if (old === undefined) out.added++
    else if (old !== clips) out.updated++
  }
  for (const line of had.keys()) if (!next.has(line)) out.removed++
  if (!compared.has(manifest)) compared.set(manifest, new WeakMap())
  compared.get(manifest)!.set(state, out)
  return out
}
