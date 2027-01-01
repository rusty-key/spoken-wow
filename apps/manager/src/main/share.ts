// Sharing sends the lines Spoken collected and the game's BroadcastText rows when the player says yes.
//
// Spoken keeps every line it had no voice for in WTF/Account/<account>/SavedVariables/
// SpokenContributions.lua (addons/Spoken/Gather.lua). The site's /contribute page takes that file
// by hand; this reads it in the player's place and sends the envelopes in it to the same route.
// It never writes there: WTF is the game's, and the game writes the file from memory at every
// logout, so anything changed in it would come back anyway. What was sent is remembered here
// instead, as hashes in share.json, with the random install id the site counts players by. To
// empty the file, the lines sent are listed in Interface/AddOns/SpokenContributions/Sent.lua, which
// the game only reads, and Spoken drops them at the next login (Gather:DropSent).
//
// No electron imports, so it can be tested the way state.ts is.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { envelopesFromSavedVariables } from '@site-contributions/saved-variables'
import { chunksOf } from '@site-contributions/upload'
import type { GameInstall, SendResult } from '../shared/types'
import { broadcastChanges } from './broadcast-cache'
import { findEntrySync, isLinked } from './guard'
import type { LocalFile } from './packs-plan'
import { t } from './i18n'
import { sha256Text } from './packs-remote'
import { log, readJsonFile, writeJsonAtomic, writeTextAtomic } from './state'

export const SHARE_URL = 'https://spoken.quest/api/contributions/batch'

/** Hashes kept; the oldest go first. Far more than one file holds (MAX_ENVELOPES). */
export const LEDGER_CAP = 20000

/** The site may take five minutes for a full file (nginx's proxy_read_timeout on the route). */
const POST_TIMEOUT_MS = 310 * 1000

export interface ShareLedger {
  /** A random v4 UUID, made when sharing is first turned on. */
  installId: string
  /** sha256 of each envelope the site took, to when; in the order they were sent. */
  sent: Record<string, string>
  lastSent?: { at: string; count: number }
  /** Each file's size and time as last read, so a poll reads only what the game has rewritten. */
  seen: Record<string, SeenFile>
  /** Each Sent.lua's size and time as last written, so a poll notices an update putting back the empty one. */
  lists: Record<string, LocalFile>
  cacheFiles: Record<string, LocalFile>
  cacheRows: Record<string, string>
}

export interface SeenFile extends LocalFile {
  /** The sentMark of each envelope in the file that was sent, so Sent.lua is built without reading it again. */
  marks?: string[]
}

function ledgerFile(dataPath: string): string {
  return path.join(dataPath, 'share.json')
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function records<T>(v: unknown, ok: (x: unknown) => x is T): Record<string, T> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {}
  return Object.fromEntries(Object.entries(v).filter(([, x]) => ok(x))) as Record<string, T>
}

function isLocalFile(x: unknown): x is LocalFile {
  const s = x as { size?: unknown; mtimeMs?: unknown }
  return typeof x === 'object' && x !== null && typeof s.size === 'number' && typeof s.mtimeMs === 'number'
}

export function loadLedger(dataPath: string): ShareLedger {
  const raw = readJsonFile<Record<string, unknown>>(ledgerFile(dataPath), {})
  const id = typeof raw.installId === 'string' && UUID_V4.test(raw.installId) ? raw.installId : ''
  const last = raw.lastSent as { at?: unknown; count?: unknown } | undefined
  return {
    installId: id,
    sent: records(raw.sent, (x): x is string => typeof x === 'string'),
    ...(last && typeof last.at === 'string' && typeof last.count === 'number' ? { lastSent: { at: last.at, count: last.count } } : {}),
    lists: records(raw.lists, isLocalFile),
    cacheFiles: records(raw.cacheFiles, isLocalFile),
    cacheRows: records(raw.cacheRows, (x): x is string => typeof x === 'string' && /^\d+:[0-9a-f]{32}$/.test(x)),
    seen: records(raw.seen, (x): x is SeenFile => {
      const marks = (x as { marks?: unknown }).marks
      return isLocalFile(x) && (marks === undefined || (Array.isArray(marks) && marks.every((m) => typeof m === 'string')))
    })
  }
}

export function saveLedger(dataPath: string, ledger: ShareLedger): void {
  writeJsonAtomic(ledgerFile(dataPath), ledger)
}

export function hashEnvelope(envelope: string): string {
  return sha256Text(envelope).slice(0, 32)
}

/**
 * Must equal Gather:SentMark: the envelope's `sum=` and its length in bytes. Not the sha256, which
 * the addon would have to compute for every line at login. Null for a sighting, which the addon
 * keeps, and for anything without a sum.
 */
export function sentMark(envelope: string): string | null {
  const sum = /\nsum=(\d+)\n$/.exec(envelope)
  return sum && !/^!SPOKEN\d+ seen\n/.test(envelope) ? `${sum[1]}:${Buffer.byteLength(envelope, 'utf8')}` : null
}

/** Sorted, so an unchanged list writes the same bytes and Sent.lua is left alone. */
export function sentLua(marks: Iterable<string>): string {
  const keys = [...new Set(marks)].sort().map((m) => `["${m}"]=true,`)
  return `-- Written by the Spoken Manager: the lines it sent, which Spoken drops at login.\nSpokenContributionsSent = {\n${keys.join('\n')}${keys.length ? '\n' : ''}}\n`
}

/** The game's Sent.lua; null without a SpokenContributions folder, or with a linked one, which is a developer's checkout. */
async function sentFileOf(game: GameInstall): Promise<string | null> {
  const folder = findEntrySync(game.addOnsPath, 'SpokenContributions')
  if (!folder) return null
  const dir = path.join(game.addOnsPath, folder)
  const file = path.join(dir, findEntrySync(dir, 'Sent.lua') ?? 'Sent.lua')
  return (await isLinked(dir)) || (await isLinked(file)) ? null : file
}

async function stamp(file: string): Promise<LocalFile | null> {
  const st = await fs.promises.stat(file).catch(() => null)
  return st && { size: st.size, mtimeMs: st.mtimeMs }
}

/**
 * Without `changed`, a file still as last written is not read at all. A failure is only logged: the
 * lines then stay in the game's file until a later poll writes the list.
 */
async function writeSentFile(ledger: ShareLedger, file: string, marks: Iterable<string>, changed: boolean): Promise<void> {
  const before = ledger.lists[file]
  const now = await stamp(file)
  if (!changed && before && now && before.size === now.size && before.mtimeMs === now.mtimeMs) return
  const text = sentLua(marks)
  try {
    if ((await fs.promises.readFile(file, 'utf8').catch(() => null)) !== text) writeTextAtomic(file, text)
    const written = await stamp(file)
    if (written) ledger.lists[file] = written
  } catch (err) {
    log('Sharing: could not write', file, err)
  }
}

/** Every SpokenContributions.lua of a game, one per account, matched ignoring case. Linked folders and files are skipped. */
export async function findContributionFiles(game: GameInstall): Promise<string[]> {
  const out: string[] = []
  const wtf = findEntrySync(game.root, 'WTF')
  const account = wtf && findEntrySync(path.join(game.root, wtf), 'Account')
  if (!wtf || !account) return out
  const accounts = path.join(game.root, wtf, account)
  if (await isLinked(accounts)) return out
  let names: string[]
  try {
    names = await fs.promises.readdir(accounts)
  } catch {
    return out
  }
  for (const name of names.sort()) {
    const dir = path.join(accounts, name)
    const sv = findEntrySync(dir, 'SavedVariables')
    if (!sv || (await isLinked(dir))) continue
    const file = findEntrySync(path.join(dir, sv), 'SpokenContributions.lua')
    if (!file) continue
    const full = path.join(dir, sv, file)
    if (await isLinked(full)) continue
    out.push(full)
  }
  return out
}

export interface SendOptions {
  dataPath: string
  /** The ledger as the caller holds it, updated in place; read from dataPath when not given. */
  ledger?: ShareLedger
  games: GameInstall[]
  appVersion: string
  contributionName?: string
  fetchImpl?: typeof fetch
  url?: string
  signal?: AbortSignal
  /** Reads every file, not only those the game rewrote since the last read ("Send now"). */
  all?: boolean
}

function remember(entries: Record<string, string>, additions: Iterable<readonly [string, string]>): void {
  for (const [key, value] of additions) {
    // Deleted first so a hash sent again moves to the newest end.
    delete entries[key]
    entries[key] = value
  }
  const keys = Object.keys(entries)
  for (const key of keys.slice(0, Math.max(0, keys.length - LEDGER_CAP))) delete entries[key]
}

/** Whether the files read now are the ledger's: an unchanged file's entry is the ledger's own object. */
function sameEntries<T>(now: Record<string, T>, before: Record<string, T>): boolean {
  const files = Object.keys(now)
  return files.length === Object.keys(before).length && files.every((file) => now[file] === before[file])
}

type SendFailure = Extract<SendResult, { outcome: 'failed' | 'rate-limited' }>

async function postSharing(opts: SendOptions, body: string, count: number): Promise<Response | SendFailure> {
  opts.signal?.throwIfAborted()
  let res: Response
  try {
    const timeout = AbortSignal.timeout(POST_TIMEOUT_MS)
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
    res = await (opts.fetchImpl ?? fetch)(opts.url ?? SHARE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': `SpokenManager/${opts.appVersion}` },
      body,
      signal
    })
  } catch (err) {
    opts.signal?.throwIfAborted()
    return { outcome: 'failed', count, error: t('share.reachSite', { why: err instanceof Error ? err.message : String(err) }) }
  }
  if (res.status === 429) return { outcome: 'rate-limited', count }
  if (!res.ok) return { outcome: 'failed', count, error: t('share.siteStatus', { status: res.status }) }
  return res
}

/** Null once the site took every row. `count` is the lines sent before, which a failure reports. */
async function sendCaches(opts: SendOptions, ledger: ShareLedger, count: number): Promise<SendFailure | null> {
  const files: Record<string, LocalFile> = {}
  const pending = new Map<string, { body: string; build: number; digest: string }>()
  for await (const { game, lang, stamps, byBuild } of broadcastChanges(opts.games, ledger.cacheFiles, opts.signal)) {
    Object.assign(files, stamps)
    for (const [build, texts] of byBuild) {
      for (const text of texts) {
        const key = `${game}:${lang}:${text.id}`
        const digest = `${build}:${sha256Text(JSON.stringify(text)).slice(0, 32)}`
        const prior = ledger.cacheRows[key]
        const sentBuild = Number(prior?.split(':', 1)[0] ?? 0)
        const queuedBuild = pending.get(key)?.build ?? 0
        if (prior === digest || sentBuild > build || queuedBuild > build) continue
        pending.set(key, { body: JSON.stringify({ game, lang, build, ...text }), build, digest })
      }
    }
  }
  const entries = [...pending.entries()]
  let offset = 0
  for (const chunk of chunksOf(entries.map(([, row]) => row.body))) {
    const res = await postSharing(opts, `{"installId":"${ledger.installId}","broadcast":[${chunk.join(',')}]}`, count)
    if ('outcome' in res) return res
    const result = (await res.json().catch(() => null)) as { broadcast?: unknown } | null
    if (typeof result?.broadcast !== 'number') return { outcome: 'failed', count, error: t('share.badResponse') }
    remember(ledger.cacheRows, entries.slice(offset, offset + chunk.length).map(([key, row]) => [key, row.digest]))
    offset += chunk.length
    saveLedger(opts.dataPath, ledger)
  }
  if (!sameEntries(files, ledger.cacheFiles)) {
    ledger.cacheFiles = files
    saveLedger(opts.dataPath, ledger)
  }
  return null
}

/**
 * Reads the games' files and sends what the site has not taken yet. The ledger is written after each
 * request the site took, so a failure part way keeps what went through; the files' sizes and
 * times only once every request went through, so after a failure they read as changed and the
 * next attempt reads them again. Throws only when aborted.
 */
export async function sendPending(opts: SendOptions): Promise<SendResult> {
  const ledger = opts.ledger ?? loadLedger(opts.dataPath)
  if (!ledger.installId) {
    // Kept at once: the site counts players by it, so it must not change between attempts.
    ledger.installId = crypto.randomUUID()
    saveLedger(opts.dataPath, ledger)
  }
  /** The envelopes not sent yet, by hash. */
  const fresh = new Map<string, string>()
  const seen: ShareLedger['seen'] = {}
  const unread: string[] = []
  /** Each file read this time: the sentMark of every envelope in it that has one, by hash. */
  const read = new Map<string, Map<string, string>>()
  const filesOf = new Map<GameInstall, string[]>()
  for (const game of opts.games) {
    const files = await findContributionFiles(game)
    filesOf.set(game, files)
    for (const file of files) {
      let st: fs.Stats
      try {
        st = await fs.promises.stat(file)
      } catch {
        continue
      }
      const before = ledger.seen[file]
      if (!opts.all && before && before.size === st.size && before.mtimeMs === st.mtimeMs) {
        seen[file] = before
        continue
      }
      seen[file] = { size: st.size, mtimeMs: st.mtimeMs }
      let text: string
      try {
        text = await fs.promises.readFile(file, 'utf8')
      } catch (err) {
        log('Sharing: could not read', file, err)
        unread.push(file)
        // A size no file has, so it is read again next time; its marks stay, as its lines were sent all the same.
        seen[file] = { size: -1, mtimeMs: -1, ...(before?.marks ? { marks: before.marks } : {}) }
        continue
      }
      const inFile = new Map<string, string>()
      for (const e of envelopesFromSavedVariables(text)) {
        const h = hashEnvelope(e)
        const mark = sentMark(e)
        if (mark) inFile.set(h, mark)
        if (!ledger.sent[h]) fresh.set(h, e)
      }
      read.set(file, inFile)
    }
  }
  // Replaced whole: a file that went away is forgotten, so it is read again if it comes back.
  // Written only when it changed: a poll that found nothing new leaves share.json alone.
  const done = async (result: SendResult): Promise<SendResult> => {
    for (const [file, inFile] of read) {
      const marks = [...inFile].flatMap(([h, mark]) => (ledger.sent[h] ? [mark] : []))
      if (marks.length) seen[file]!.marks = marks
    }
    let dirty = !sameEntries(seen, ledger.seen)
    ledger.seen = seen
    const lists = JSON.stringify(ledger.lists)
    for (const [game, paths] of filesOf) {
      const file = await sentFileOf(game)
      if (file) await writeSentFile(ledger, file, paths.flatMap((f) => seen[f]?.marks ?? []), read.size > 0)
    }
    dirty ||= JSON.stringify(ledger.lists) !== lists
    if (dirty) saveLedger(opts.dataPath, ledger)
    return result
  }
  const unreadPart = unread.length ? { unread } : {}

  const hashes = [...fresh.keys()]
  let count = 0
  for (const chunk of chunksOf([...fresh.values()])) {
    const res = await postSharing(opts, JSON.stringify({ envelopes: chunk, installId: ledger.installId, name: opts.contributionName || undefined }), count)
    if ('outcome' in res) return res
    const at = new Date().toISOString()
    // Chunks keep the envelopes' order, so the chunk's hashes are the next ones in line.
    remember(ledger.sent, hashes.slice(count, count + chunk.length).map((hash) => [hash, at]))
    count += chunk.length
    ledger.lastSent = { at, count }
    saveLedger(opts.dataPath, ledger)
  }
  // Only after a logout, when the game writes Spoken's file: a session's cache grows as the player
  // meets NPCs, and an upload at each poll would spend the hourly allowance the lines need.
  if (read.size > 0 || opts.all) {
    const failure = await sendCaches(opts, ledger, count)
    if (failure) return failure
  }
  return done(count ? { outcome: 'sent', count, ...unreadPart } : { outcome: 'nothing', ...unreadPart })
}

/** A new install id; what was sent stays sent. */
export function resetInstallId(dataPath: string, ledger: ShareLedger = loadLedger(dataPath)): void {
  ledger.installId = crypto.randomUUID()
  saveLedger(dataPath, ledger)
}
