import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { CHANNELS } from '../src/shared/api'
import type { GameInstall, SharingStatus } from '../src/shared/types'
import { ManagerService, SHARE_BACKOFF_MS } from '../src/main/service'
import { findContributionFiles, hashEnvelope, LEDGER_CAP, loadLedger, saveLedger, sendPending, sentLua, sentMark } from '../src/main/share'
import { loadSettings, sanitizeSettings, writeTextAtomic } from '../src/main/state'
import { makeGame, tmpDir, write } from './helpers'

/** An envelope as the addon writes it; the manager never checks the sum, the site does. */
function envelope(n: number): string {
  return `!SPOKEN1 quests\naddon=SpokenQuests/3.5.0\nlocale=enUS\npack=enUS\nquest=${n}\nevent=accept\ntext<<\nLine ${n}.\n>>\nsum=1\n`
}

/** A SavedVariables file as the game writes it: each string with Lua's %q escapes. */
function savedVariables(envelopes: string[]): string {
  const lines = envelopes.map((e, i) => `\t\t{\n\t\t\t["key"] = "k${i}",\n\t\t\t["envelope"] = "${e.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}",\n\t\t},`)
  return `\nSpokenContributionsDB = {\n\t["Enabled"] = true,\n\t["Lines"] = {\n${lines.join('\n')}\n\t},\n}\n`
}

function contributionsFile(game: GameInstall, account: string, folder = 'SavedVariables', name = 'SpokenContributions.lua'): string {
  return path.join(game.root, 'WTF', 'Account', account, folder, name)
}

type Posted = { envelopes: string[]; broadcast?: unknown[]; installId: string; name?: string }

/** A fetch that records each request and answers with the next status (200 once they run out). */
function fakeSite(statuses: number[] = []) {
  const posted: Posted[] = []
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Posted
    posted.push(body)
    const status = statuses.shift() ?? 200
    return Response.json({ ok: status === 200, ...(body.broadcast ? { broadcast: body.broadcast.length } : {}) }, { status })
  }) as unknown as typeof fetch
  return { posted, fetchImpl }
}

async function setup() {
  const base = tmpDir()
  const game = await makeGame(base)
  const dataPath = tmpDir()
  return { game, dataPath }
}

describe('findContributionFiles', () => {
  it('finds each account’s file whatever its case, and nothing else', async () => {
    const { game } = await setup()
    write(contributionsFile(game, 'ALPHA'), savedVariables([envelope(1)]))
    write(contributionsFile(game, 'BETA', 'savedvariables', 'spokencontributions.lua'), savedVariables([envelope(2)]))
    write(contributionsFile(game, 'GAMMA', 'SavedVariables', 'Spoken.lua'), 'SpokenSettings = {}')
    const files = await findContributionFiles(game)
    expect(files.map((f) => path.relative(game.root, f))).toEqual([
      path.join('WTF', 'Account', 'ALPHA', 'SavedVariables', 'SpokenContributions.lua'),
      path.join('WTF', 'Account', 'BETA', 'savedvariables', 'spokencontributions.lua')
    ])
  })

  it('skips a linked account folder', async () => {
    const { game } = await setup()
    const elsewhere = tmpDir()
    write(path.join(elsewhere, 'SavedVariables', 'SpokenContributions.lua'), savedVariables([envelope(1)]))
    fs.mkdirSync(path.join(game.root, 'WTF', 'Account'), { recursive: true })
    fs.symlinkSync(elsewhere, path.join(game.root, 'WTF', 'Account', 'LINKED'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(await findContributionFiles(game)).toEqual([])
  })

  it('is empty for a game with no WTF folder', async () => {
    const { game } = await setup()
    expect(await findContributionFiles(game)).toEqual([])
  })
})

describe('sendPending', () => {
  it('sends game cache rows alongside gathered lines and retries a failed cache without resending the lines', async () => {
    const { dataPath, game } = await setup()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    const dir = path.join(game.root, 'Cache', 'ADB', 'esMX')
    write(path.join(dir, 'DBCache.bin'), broadcastCache(70000, [[7, 'Viejo'], [8, 'Tabla distinta', 1]]))
    write(path.join(dir, 'DBCache.bin70001.tmp'), broadcastCache(70001, [[7, 'Hola']]))
    write(path.join(dir, 'DBCache.bin.bak'), broadcastCache(70005, [[9, 'Ignorado']]))

    const site = fakeSite([200, 500, 200])
    const opts = { dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl }
    expect(await sendPending(opts)).toMatchObject({ outcome: 'failed', count: 1 })
    // Cache rows are not lines: the count the player reads stays the lines'.
    expect(await sendPending(opts)).toEqual({ outcome: 'nothing' })
    expect(loadLedger(dataPath).lastSent?.count).toBe(1)
    expect(await sendPending({ ...opts, all: true })).toEqual({ outcome: 'nothing' })
    const cache = { game: 'classic', lang: 'esMX', build: 70001, id: 7, text: 'Hola', text1: '' }
    expect(site.posted.map((post) => post.envelopes ?? post.broadcast)).toEqual([[envelope(1)], [cache], [cache]])
    expect(new Set(site.posted.map((post) => post.installId)).size).toBe(1)
  })

  it('leaves a cache that grows during a session until the logout, or each poll would be an upload', async () => {
    const { dataPath, game } = await setup()
    const lines = contributionsFile(game, 'A')
    write(lines, savedVariables([envelope(1)]))
    const session = path.join(game.root, 'Cache', 'ADB', 'esMX', 'DBCache.bin70001.tmp')
    write(session, broadcastCache(70001, [[7, 'Hola']]))
    const site = fakeSite()
    const opts = { dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl }
    await sendPending(opts)
    expect(site.posted).toHaveLength(2)

    write(session, broadcastCache(70001, [[7, 'Hola'], [8, 'Adiós']]))
    expect(await sendPending(opts)).toEqual({ outcome: 'nothing' })
    expect(site.posted).toHaveLength(2)

    // The game writes the file again at logout, new lines or not.
    const logout = new Date(Date.now() + 60_000)
    fs.utimesSync(lines, logout, logout)
    expect(await sendPending(opts)).toEqual({ outcome: 'nothing' })
    expect(site.posted[2]?.broadcast).toEqual([{ game: 'classic', lang: 'esMX', build: 70001, id: 8, text: 'Adiós', text1: '' }])
  })

  it('sends each envelope once, across accounts, with a lasting install id', async () => {
    const { game, dataPath } = await setup()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1), envelope(2)]))
    write(contributionsFile(game, 'B'), savedVariables([envelope(2), envelope(3)]))
    const site = fakeSite()

    const first = await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    expect(first).toEqual({ outcome: 'sent', count: 3 })
    expect(site.posted).toHaveLength(1)
    expect(site.posted[0]!.envelopes).toEqual([envelope(1), envelope(2), envelope(3)])
    const id = site.posted[0]!.installId
    expect(id).toMatch(/^[0-9a-f-]{36}$/)

    // Unchanged files are not read again, and share.json is not rewritten.
    const ledgerFile = path.join(dataPath, 'share.json')
    fs.utimesSync(ledgerFile, 1, 1)
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'nothing' })
    expect(fs.statSync(ledgerFile).mtimeMs).toBe(1000)

    // The game rewrites a file with one new line: only that one goes.
    write(contributionsFile(game, 'A'), savedVariables([envelope(1), envelope(2), envelope(4)]))
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1 })
    expect(site.posted[1]).toEqual({ envelopes: [envelope(4)], installId: id })
    expect(loadLedger(dataPath).lastSent?.count).toBe(1)
  })

  it('keeps nothing as sent when the site refuses, and sends it all on the next try', async () => {
    const { game, dataPath } = await setup()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1), envelope(2)]))
    const site = fakeSite([500])
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toMatchObject({ outcome: 'failed', count: 0 })
    expect(Object.keys(loadLedger(dataPath).sent)).toEqual([])

    // The file has not changed, and is read again all the same.
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 2 })
    expect(site.posted[0]!.installId).toBe(site.posted[1]!.installId)
  })

  it('names the files it could not read, and still sends the readable ones', async () => {
    const { game, dataPath } = await setup()
    const locked = contributionsFile(game, 'B')
    fs.mkdirSync(locked, { recursive: true })
    const site = fakeSite()
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'nothing', unread: [locked] })
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1, unread: [locked] })
    expect(site.posted).toHaveLength(1)
  })

  it('stops on a 429 and keeps the chunks that went before it', async () => {
    const { game, dataPath } = await setup()
    const many = Array.from({ length: 2001 }, (_, i) => envelope(i))
    write(contributionsFile(game, 'A'), savedVariables(many))
    const site = fakeSite([200, 429])
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'rate-limited', count: 2000 })
    expect(Object.keys(loadLedger(dataPath).sent)).toHaveLength(2000)
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1 })
    expect(site.posted[2]!.envelopes).toEqual([envelope(2000)])
  })

  it('sends the whole envelopes of a file cut short, and the cut one after the game writes it again', async () => {
    const { game, dataPath } = await setup()
    const full = savedVariables([envelope(1), envelope(2)])
    write(contributionsFile(game, 'A'), full.slice(0, full.indexOf('Line 2')))
    const site = fakeSite()
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1 })
    write(contributionsFile(game, 'A'), full)
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1 })
    expect(site.posted[1]!.envelopes).toEqual([envelope(2)])
  })

  it('forgets the oldest hashes past the cap', async () => {
    const { game, dataPath } = await setup()
    const ledger = loadLedger(dataPath)
    for (let i = 0; i < LEDGER_CAP; i++) ledger.sent[`old${i}`] = '2026-01-01T00:00:00Z'
    saveLedger(dataPath, ledger)
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: fakeSite().fetchImpl })
    const sent = loadLedger(dataPath).sent
    expect(Object.keys(sent)).toHaveLength(LEDGER_CAP)
    expect(sent.old0).toBeUndefined()
    expect(sent[hashEnvelope(envelope(1))]).toBeDefined()
  })
})

function broadcastCache(build: number, rows: Array<[number, string, number?]>): Buffer {
  const header = Buffer.alloc(44)
  header.write('XFTH')
  header.writeUInt32LE(build, 8)
  const records = rows.map(([id, text, table = 0x021826bb]) => {
    const payload = Buffer.from(`${text}\0\0`)
    const record = Buffer.alloc(32)
    record.write('XFTH')
    record.writeUInt32LE(table, 16)
    record.writeUInt32LE(id, 20)
    record.writeUInt32LE(payload.length, 24)
    record.writeUInt32LE(1, 28)
    return Buffer.concat([record, payload])
  })
  return Buffer.concat([header, ...records])
}

describe('Sent.lua', () => {
  const summed = (n: number): string => `!SPOKEN1 quests\nquest=${n}\ntext<<\nLíne ${n}.\n>>\nsum=${1000 + n}\n`

  const listed = (...envelopes: string[]): string => sentLua(envelopes.map((e) => sentMark(e)!))

  function sentFile(game: GameInstall): string {
    return path.join(game.addOnsPath, 'SpokenContributions', 'Sent.lua')
  }

  function addon(game: GameInstall): void {
    write(path.join(game.addOnsPath, 'SpokenContributions', 'SpokenContributions.toc'), '## SavedVariables: SpokenContributionsDB\nSent.lua\n')
  }

  it('marks an envelope by its sum and its length in bytes, as the addon does', () => {
    // The same envelope and mark as gather_test.lua's, so the two sides cannot drift apart.
    expect(sentMark('!SPOKEN1 quests\ntext<<\nCafé.\n>>\nsum=42\n')).toBe('42:40')
    expect(sentMark('!SPOKEN1 quests\n')).toBeNull()
    expect(sentLua(['2:5', '1:5', '2:5'])).toBe('-- Written by the Spoken Manager: the lines it sent, which Spoken drops at login.\nSpokenContributionsSent = {\n["1:5"]=true,\n["2:5"]=true,\n}\n')
  })

  it("lists every account's sent lines, and only the lines still in the files", async () => {
    const { game, dataPath } = await setup()
    addon(game)
    write(contributionsFile(game, 'A'), savedVariables([summed(1), summed(2)]))
    write(contributionsFile(game, 'B'), savedVariables([summed(3)]))
    const site = fakeSite()
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    expect(fs.readFileSync(sentFile(game), 'utf8')).toBe(listed(summed(1), summed(2), summed(3)))

    // The game dropped the sent lines at login and kept a new one: Sent.lua lists that one once it is sent.
    write(contributionsFile(game, 'A'), savedVariables([summed(4)]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    expect(fs.readFileSync(sentFile(game), 'utf8')).toBe(listed(summed(3), summed(4)))
  })

  it('lists nothing the site refused', async () => {
    const { game, dataPath } = await setup()
    addon(game)
    write(contributionsFile(game, 'A'), savedVariables([summed(1)]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: fakeSite([500]).fetchImpl })
    expect(fs.existsSync(sentFile(game))).toBe(false)
  })

  it('keeps listing the lines of a file it cannot read, however many polls in a row', async () => {
    const { game, dataPath } = await setup()
    addon(game)
    const file = contributionsFile(game, 'A')
    write(file, savedVariables([summed(1)]))
    const site = fakeSite()
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    fs.rmSync(file)
    fs.mkdirSync(file)
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'nothing', unread: [file] })
    write(contributionsFile(game, 'B'), savedVariables([summed(2)]))
    expect(await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })).toEqual({ outcome: 'sent', count: 1, unread: [file] })
    expect(fs.readFileSync(sentFile(game), 'utf8')).toBe(listed(summed(1), summed(2)))
  })

  it('writes the list again when an update puts back the empty one, though no file changed', async () => {
    const { game, dataPath } = await setup()
    addon(game)
    write(contributionsFile(game, 'A'), savedVariables([summed(1)]))
    const site = fakeSite()
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    write(sentFile(game), 'SpokenContributionsSent = {}\n')
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    expect(fs.readFileSync(sentFile(game), 'utf8')).toBe(listed(summed(1)))

    // Left as written, it is not read again: a poll that changed nothing leaves share.json alone.
    const ledgerFile = path.join(dataPath, 'share.json')
    fs.utimesSync(ledgerFile, 1, 1)
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: site.fetchImpl })
    expect(fs.statSync(ledgerFile).mtimeMs).toBe(1000)
  })

  it('lists no sightings, which the addon keeps', async () => {
    const { game, dataPath } = await setup()
    addon(game)
    const sighting = '!SPOKEN1 seen\nnpc=creature:1\nzones=1\nsum=5\n'
    write(contributionsFile(game, 'A'), savedVariables([summed(1), sighting]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: fakeSite().fetchImpl })
    expect(sentMark(sighting)).toBeNull()
    expect(fs.readFileSync(sentFile(game), 'utf8')).toBe(listed(summed(1)))
  })

  it('writes nowhere without the SpokenContributions folder, and never into a linked one', async () => {
    const { game, dataPath } = await setup()
    write(contributionsFile(game, 'A'), savedVariables([summed(1)]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: fakeSite().fetchImpl })
    expect(fs.existsSync(path.join(game.addOnsPath, 'SpokenContributions'))).toBe(false)

    const checkout = tmpDir()
    write(path.join(checkout, 'Sent.lua'), 'SpokenContributionsSent = {}\n')
    fs.mkdirSync(game.addOnsPath, { recursive: true })
    fs.symlinkSync(checkout, path.join(game.addOnsPath, 'SpokenContributions'), 'junction')
    write(contributionsFile(game, 'A'), savedVariables([summed(1), summed(2)]))
    await sendPending({ dataPath, games: [game], appVersion: '0.1.0', fetchImpl: fakeSite().fetchImpl })
    expect(fs.readFileSync(path.join(checkout, 'Sent.lua'), 'utf8')).toBe('SpokenContributionsSent = {}\n')
  })
})

describe('sharing settings', () => {
  it("starts unset, and an unknown stored value is read as unset", () => {
    expect(sanitizeSettings({}).sharing).toBe('unset')
    expect(sanitizeSettings({ sharing: 'yes please' }).sharing).toBe('unset')
    expect(sanitizeSettings({ sharing: 'off' }).sharing).toBe('off')
  })
})

describe('ManagerService sharing', () => {
  it('uses the same setting to share both sources without signing in', async () => {
    const { svc, game, site } = await service()
    write(path.join(game.root, 'Cache', 'ADB', 'esMX', 'DBCache.bin'), broadcastCache(70001, [[7, 'Hola']]))
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))

    expect(await svc.shareTick(false)).toBeNull()
    expect(site.posted).toHaveLength(0)

    svc.setSettings({ sharing: 'on' })
    expect(await svc.sendNow()).toEqual({ outcome: 'nothing' })
    expect(site.posted.map((post) => post.envelopes ?? post.broadcast)).toEqual([
      [envelope(1)], [{ game: 'classic', lang: 'esMX', build: 70001, id: 7, text: 'Hola', text1: '' }]
    ])
  })

  async function service(statuses: number[] = []) {
    const { game, dataPath } = await setup()
    const site = fakeSite(statuses)
    const sent: { channel: string; payload: unknown }[] = []
    const svc = new ManagerService({
      dataPath,
      appVersion: '0.1.0',
      packsBaseUrl: 'http://127.0.0.1:9/',
      send: (channel, payload) => sent.push({ channel, payload }),
      fetchImpl: site.fetchImpl,
      autoPaths: [game.root]
    })
    await svc.init()
    return { svc, game, dataPath, site, sent }
  }

  it('sends nothing until the player says yes, then sends at once', async () => {
    const { svc, game, dataPath, site, sent } = await service()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    expect(await svc.shareTick(true)).toBeNull()
    await expect(svc.sendNow()).rejects.toThrow('Turn on Sharing first.')
    expect(site.posted).toHaveLength(0)

    svc.setSettings({ sharing: 'on' })
    expect(loadSettings(dataPath).sharing).toBe('on')
    await svc.sendNow()
    expect(site.posted).toHaveLength(1)
    const last = sent.filter((s) => s.channel === CHANNELS.sharingChanged).at(-1)?.payload as SharingStatus
    expect(last).toMatchObject({ sending: false, lastSent: { count: 1 } })
    expect(svc.snapshot().sharingStatus?.lastSent?.count).toBe(1)
  })

  it('Send Now resolves with how its own send ended', async () => {
    const { svc, game, site } = await service()
    svc.setSettings({ sharing: 'on' })
    expect(await svc.sendNow()).toEqual({ outcome: 'nothing' })
    write(contributionsFile(game, 'A'), savedVariables([envelope(1), envelope(2)]))
    expect(await svc.sendNow()).toEqual({ outcome: 'sent', count: 2 })
    expect(await svc.sendNow()).toEqual({ outcome: 'nothing' })
    expect(site.posted).toHaveLength(1)
    expect(site.posted[0]).not.toHaveProperty('name')
  })

  it('saves an optional name and includes it in manual and automatic sends until cleared', async () => {
    const { svc, game, dataPath, site } = await service()
    const file = contributionsFile(game, 'A')

    svc.setSettings({ contributionName: '  Lorekeeper  ' })
    expect(loadSettings(dataPath).contributionName).toBe('Lorekeeper')
    expect(await svc.shareTick(true)).toBeNull()

    svc.setSettings({ sharing: 'on' })
    await svc.sendNow()
    write(file, savedVariables([envelope(1)]))
    expect(await svc.sendNow()).toEqual({ outcome: 'sent', count: 1 })
    write(file, savedVariables([envelope(1), envelope(2)]))
    expect(await svc.shareTick(false)).toEqual({ outcome: 'sent', count: 1 })

    svc.setSettings({ contributionName: '   ' })
    expect(loadSettings(dataPath).contributionName).toBe('')
    write(file, savedVariables([envelope(1), envelope(2), envelope(3)]))
    expect(await svc.sendNow()).toEqual({ outcome: 'sent', count: 1 })
    expect(site.posted.map(({ envelopes, name }) => [envelopes, name])).toEqual([
      [[envelope(1)], 'Lorekeeper'],
      [[envelope(2)], 'Lorekeeper'],
      [[envelope(3)], undefined]
    ])
    expect(site.posted[2]).not.toHaveProperty('name')
  })

  it('Send Now waits for the send that turning Sharing on started, then reports its own', async () => {
    const { svc, game, site } = await service()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    svc.setSettings({ sharing: 'on' })
    expect(await svc.sendNow()).toEqual({ outcome: 'nothing' })
    expect(site.posted).toHaveLength(1)
    expect(svc.sharingStatus.lastSent?.count).toBe(1)
  })

  it('a file it could not read shows no error and does not delay the next send', async () => {
    const { svc, game } = await service()
    fs.mkdirSync(contributionsFile(game, 'A'), { recursive: true })
    svc.setSettings({ sharing: 'on' })
    expect(await svc.sendNow()).toMatchObject({ outcome: 'nothing', unread: [expect.any(String)] })
    expect(svc.sharingStatus.error).toBeUndefined()
    expect(await svc.shareTick(false)).toMatchObject({ outcome: 'nothing' })
  })

  it('waits after a failure, and Send Now does not', async () => {
    const { svc, game, site } = await service([500, 500])
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    svc.setSettings({ sharing: 'on' })
    expect(await svc.sendNow()).toMatchObject({ outcome: 'failed' })
    expect(svc.sharingStatus.error).toBe('The site answered 500.')
    const posts = site.posted.length
    expect(await svc.shareTick(false)).toBeNull()
    expect(site.posted).toHaveLength(posts)
    await svc.sendNow()
    expect(site.posted.length).toBeGreaterThan(posts)
    expect(SHARE_BACKOFF_MS[0]).toBe(60 * 1000)
  })

  it('stops a send when the player turns sharing off', async () => {
    const { game, dataPath } = await setup()
    write(contributionsFile(game, 'A'), savedVariables([envelope(1)]))
    let release: () => void = () => undefined
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        release = () => resolve(new Response('{}', { status: 200 }))
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })) as unknown as typeof fetch
    const svc = new ManagerService({ dataPath, appVersion: '0.1.0', packsBaseUrl: 'http://127.0.0.1:9/', send: () => undefined, fetchImpl, autoPaths: [game.root] })
    await svc.init()
    svc.settings = { ...svc.settings, sharing: 'on' }
    const running = svc.shareTick(true)
    await new Promise((r) => setTimeout(r, 20))
    svc.setSettings({ sharing: 'off' })
    expect(await running).toBeNull()
    release()
    expect(Object.keys(loadLedger(dataPath).sent)).toEqual([])
  })
})

describe('writeTextAtomic', () => {
  it('never makes the folder it writes into', () => {
    const gone = path.join(tmpDir(), 'SpokenContributions')
    expect(() => writeTextAtomic(path.join(gone, 'Sent.lua'), 'x')).toThrow()
    expect(fs.existsSync(gone)).toBe(false)
  })
})
