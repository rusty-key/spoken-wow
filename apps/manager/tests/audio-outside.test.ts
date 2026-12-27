// Voice files kept outside AddOns: `<game>/Sound/Spoken/<pack>/`. A pack is two folders then, and every
// change to it must leave both as they were or both new.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import yauzl from 'yauzl'
import { CHANNELS } from '../src/shared/api'
import { productById } from '../src/shared/products'
import type { GameInstall, JobProgress } from '../src/shared/types'
import { cleanLeftovers } from '../src/main/cleanup'
import { zipFolder } from '../src/main/contributor-upload'
import { applyChanges, defaultOps, installProduct, recoverInterrupted, uninstallProduct, workDir, type FsOps, type JobContext } from '../src/main/install'
import { outsideRoot, outsideWorkDir, tidyOutside } from '../src/main/outside'
import { parseIndex, parseManifest, type ChannelManifest } from '../src/main/packs-remote'
import { loadPackState } from '../src/main/packs-state'
import { moveVoiceFiles, syncPacks } from '../src/main/packs-sync'
import { ManagerService } from '../src/main/service'
import { folderKey } from '../src/main/guard'
import { loadState, updateState } from '../src/main/state'
import { channelFixture, channelKeys, serveChannel, type PackSpec } from './channel-helpers'
import { collect, makeGame, release, serveBuffer, startServer, tmpDir, toc, write, yazlZip, type TestServer } from './helpers'

const servers: TestServer[] = []
afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close()
})

const keys = channelKeys()
const PACK = 'SpokenPlacesAudio_deDE'
const TOC = `${PACK}.toc`
const product = productById('places-audio-deDE')!
const v1: PackSpec = { packId: PACK, rev: '20261018T000000Z', files: { [TOC]: 'toc', 'Lookup.lua': 'v1', 'Sounds/1/01.ogg': 'one', 'Sounds/2.ogg': 'two' } }
const v2: PackSpec = { packId: PACK, rev: '20261019T000000Z', files: { [TOC]: 'toc', 'Lookup.lua': 'v2', 'Sounds/1/01.ogg': 'ONE!', 'Sounds/3.ogg': 'three' } }
const LUA = { [TOC]: 'toc', 'Lookup.lua': 'v1' }
const CLIPS = { 'Sounds/1/01.ogg': 'one', 'Sounds/2.ogg': 'two' }

async function channel(spec: PackSpec): Promise<{ manifest: ChannelManifest; base: string; server: TestServer }> {
  const fx = channelFixture(keys, [spec])
  const s = await serveChannel(fx)
  servers.push(s)
  const index = parseIndex(JSON.stringify(fx.index))
  return { manifest: parseManifest(fx.manifestSigned[PACK]!, PACK, index.packs[PACK]!), base: s.base, server: s }
}

let jobs = 0
function ctx(data: string, extra: Partial<JobContext> = {}): JobContext {
  return { jobId: `job${++jobs}`, dataPath: data, downloadsPath: tmpDir(), keepDownloads: false, emit: collect().emit, backoffMs: 1, attempts: 2, isRunning: async () => false, ...extra }
}

function filesIn(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(root)) return out
  for (const e of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const p = path.join(e.parentPath, e.name)
    out[path.relative(root, p).split(path.sep).join('/')] = fs.readFileSync(p, 'utf8')
  }
  return out
}
const inside = (g: GameInstall) => filesIn(path.join(g.addOnsPath, PACK))
const outside = (g: GameInstall) => filesIn(path.join(outsideRoot(g), PACK))
const blobRequests = (s: TestServer) => s.requests.filter((r) => r.url.startsWith('/blobs/')).length

async function installed(on = true): Promise<{ game: GameInstall; data: string }> {
  const game = await makeGame(tmpDir())
  const data = tmpDir()
  const { manifest, base } = await channel(v1)
  await syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: on }, ctx(data))
  return { game, data }
}

/** File operations whose `n`th rename fails, and every later one too with `forGood`. */
function failingRename(n: number, forGood = false): Partial<FsOps> {
  let count = 0
  return {
    rename: async (from, to) => {
      count++
      if (count === n || (forGood && count > n)) throw Object.assign(new Error('busy'), { code: 'EIO' })
      await defaultOps.rename(from, to)
    }
  }
}

describe('syncing a pack with its voice files outside AddOns', () => {
  it('puts the clips under Sound/Spoken and the rest in AddOns, leaving nothing else behind', async () => {
    const { game } = await installed()
    expect(inside(game)).toEqual(LUA)
    expect(outside(game)).toEqual(CLIPS)
    expect(path.relative(game.root, outsideRoot(game))).toBe(path.join('Sound', 'Spoken'))
    expect(fs.readdirSync(outsideRoot(game))).toEqual([PACK])
  })

  it('updates by fetching only what changed, and tells a running game to restart rather than /reload', async () => {
    const { game, data } = await installed()
    const { manifest, base, server } = await channel(v2)
    const res = await syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: true }, ctx(data, { isRunning: async () => true }))
    expect(inside(game)).toEqual({ [TOC]: 'toc', 'Lookup.lua': 'v2' })
    expect(outside(game)).toEqual({ 'Sounds/1/01.ogg': 'ONE!', 'Sounds/3.ogg': 'three' })
    expect(blobRequests(server)).toBe(3)
    expect(res.message).toContain('Restart')
    expect(res.message).not.toContain('/reload')
  })

  it('repairs a clip damaged or missing there', async () => {
    const { game, data } = await installed()
    fs.writeFileSync(path.join(outsideRoot(game), PACK, 'Sounds', '2.ogg'), 'TWO')
    fs.rmSync(path.join(outsideRoot(game), PACK, 'Sounds', '1'), { recursive: true })
    const { manifest, base, server } = await channel(v1)
    await syncPacks(game, { product, manifests: [manifest], baseUrl: base, repair: true, outside: true }, ctx(data))
    expect(outside(game)).toEqual(CLIPS)
    expect(blobRequests(server)).toBe(2)
  })

  // Each rename of the swap: AddOns folder out and in, then the clips' folder out and in.
  for (const n of [1, 2, 3, 4]) {
    it(`a swap that fails at step ${n} leaves both folders as they were`, async () => {
      const { game, data } = await installed()
      const { manifest, base } = await channel(v2)
      await expect(syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: true }, ctx(data, { ops: failingRename(n) }))).rejects.toThrow('Nothing was changed')
      expect(inside(game)).toEqual(LUA)
      expect(outside(game)).toEqual(CLIPS)
      expect(loadPackState(game, PACK)?.rev).toBe(v1.rev)
    })
  }

  it('a swap that could not be undone is undone at the next start', async () => {
    const { game, data } = await installed()
    const { manifest, base } = await channel(v2)
    await expect(syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: true }, ctx(data, { ops: failingRename(4, true) }))).rejects.toThrow(path.join('Sound', 'Spoken', PACK))
    expect(await recoverInterrupted(game)).toEqual([])
    await cleanLeftovers([game], tmpDir())
    expect(inside(game)).toEqual(LUA)
    expect(outside(game)).toEqual(CLIPS)
  })

  it('a journal cannot name a folder in Sound that is no voice pack', async () => {
    const game = await makeGame(tmpDir())
    const other = path.join(outsideRoot(game), 'Mine')
    write(path.join(other, 'a.ogg'), 'mine')
    write(path.join(workDir(game), 'staging', 'journal.json'), JSON.stringify({ productId: 'x', entries: [{ folder: 'Mine', hadOld: false, phase: 'placed', outside: true }] }))
    await recoverInterrupted(game)
    expect(filesIn(other)).toEqual({ 'a.ogg': 'mine' })
  })

  it.skipIf(process.platform === 'win32')('refuses a linked Sound, Spoken or pack folder', async () => {
    for (const at of [['Sound'], ['Sound', 'Spoken'], ['Sound', 'Spoken', PACK]]) {
      const game = await makeGame(tmpDir())
      const elsewhere = tmpDir()
      fs.mkdirSync(path.join(game.root, ...at.slice(0, -1)), { recursive: true })
      fs.symlinkSync(elsewhere, path.join(game.root, ...at))
      const { manifest, base } = await channel(v1)
      await expect(syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: true }, ctx(tmpDir()))).rejects.toThrow('link to another folder')
      expect(fs.readdirSync(elsewhere)).toEqual([])
      expect(inside(game)).toEqual({})
    }
  })
})

describe('tidying up', () => {
  it("leaves a player's own link in Sound alone", async () => {
    for (const at of [['Sound'], ['Sound', 'Spoken']]) {
      const game = await makeGame(tmpDir())
      const link = path.join(game.root, ...at)
      fs.mkdirSync(path.dirname(link), { recursive: true })
      fs.symlinkSync(tmpDir(), link, 'junction')
      const rmdir = vi.spyOn(fs.promises, 'rmdir')
      await tidyOutside(game)
      // Only Windows removes a link this way, so elsewhere the call itself is what shows the fault.
      expect(rmdir).not.toHaveBeenCalled()
      rmdir.mockRestore()
      expect(fs.lstatSync(link).isSymbolicLink()).toBe(true)
    }
  })
})

describe('moving installed packs', () => {
  const move = (game: GameInstall, data: string, on: boolean, extra: Partial<JobContext> = {}, link?: (a: string, b: string) => Promise<void>) =>
    moveVoiceFiles(game, { folders: [PACK], outside: on, ...(link ? { link } : {}) }, ctx(data, extra))

  it('moves out and back, and a sync after each has nothing to download', async () => {
    const { game, data } = await installed(false)
    expect(inside(game)).toEqual(v1.files)
    const { manifest, base, server } = await channel(v1)
    await move(game, data, true)
    expect(inside(game)).toEqual(LUA)
    expect(outside(game)).toEqual(CLIPS)
    expect(fs.existsSync(outsideWorkDir(game))).toBe(false)
    await syncPacks(game, { product, manifests: [manifest], baseUrl: base, outside: true }, ctx(data))
    await move(game, data, false)
    expect(inside(game)).toEqual(v1.files)
    expect(fs.existsSync(outsideRoot(game))).toBe(false)
    await syncPacks(game, { product, manifests: [manifest], baseUrl: base }, ctx(data))
    expect(blobRequests(server)).toBe(0)
  })

  it("keeps only another addon manager's copy, moving in or out", async () => {
    for (const on of [false, true]) {
      const { game, data } = await installed()
      write(path.join(game.addOnsPath, PACK, 'Sounds', '1', '01.ogg'), 'theirs')
      await move(game, data, on)
      const clips = { 'Sounds/1/01.ogg': 'theirs' }
      expect(inside(game)).toEqual(on ? LUA : { ...LUA, ...clips })
      expect(outside(game)).toEqual(on ? clips : {})
      expect(fs.existsSync(outsideRoot(game))).toBe(on)
    }
  })

  it('copies on a drive without hard links', async () => {
    const { game, data } = await installed(false)
    await move(game, data, true, {}, async () => Promise.reject(new Error('no links')))
    expect(inside(game)).toEqual(LUA)
    expect(outside(game)).toEqual(CLIPS)
  })

  it.each([true, false])('checks the space of the drive the clips go to when AddOns is on another one (on: %s)', async (on) => {
    const { game, data } = await installed(!on)
    const sound = path.join(game.root, 'Sound')
    const inSound = (p: string): boolean => p.startsWith(sound)
    const link = async (from: string, to: string): Promise<void> => {
      if (inSound(from) !== inSound(to)) throw Object.assign(new Error('EXDEV: cross-device link'), { code: 'EXDEV' })
      await fs.promises.link(from, to)
    }
    const asked: string[] = []
    const real = await fs.promises.statfs(game.root)
    const statfs = vi.spyOn(fs.promises, 'statfs').mockImplementation((async (p: string) => {
      asked.push(p)
      return { ...real, bavail: 0 }
    }) as unknown as typeof fs.promises.statfs)
    try {
      await expect(move(game, data, on, {}, link)).rejects.toThrow('Not enough free space')
    } finally {
      statfs.mockRestore()
    }
    expect(asked).toEqual([on ? game.root : game.addOnsPath])
    expect(inside(game)).toEqual(on ? v1.files : LUA)
    expect(outside(game)).toEqual(on ? {} : CLIPS)
  })

  it.each([true, false])('a clip the running game holds open leaves every file where it was (on: %s)', async (on) => {
    const { game, data } = await installed(!on)
    const before = [inside(game), outside(game)]
    const held = on ? path.join(game.addOnsPath, PACK) : path.join(outsideRoot(game), PACK)
    const rename: FsOps['rename'] = async (from, to) => {
      if (from === held) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      await defaultOps.rename(from, to)
    }
    await expect(move(game, data, on, { isRunning: async () => true, ops: { rename } })).rejects.toThrow(/Nothing was changed.*close the game/i)
    expect([inside(game), outside(game)]).toEqual(before)
  })

  for (const n of [1, 2, 3]) {
    it(`a move that fails at step ${n} leaves the pack in AddOns`, async () => {
      const { game, data } = await installed(false)
      await expect(move(game, data, true, { ops: failingRename(n) })).rejects.toThrow('Nothing was changed')
      expect(inside(game)).toEqual(v1.files)
      expect(outside(game)).toEqual({})
    })
  }

  it('counts the files moved, without an event for each', async () => {
    const { game, data } = await installed(false)
    for (let i = 0; i < 500; i++) write(path.join(game.addOnsPath, PACK, 'Sounds', 'many', `${i}.ogg`), 'x')
    const events = collect()
    await move(game, data, true, { emit: events.emit })
    const counted = events.events.filter((p) => p.total > 0)
    const total = Object.keys(v1.files).length + 500
    expect(counted.every((p) => p.unit === 'files' && p.total === total)).toBe(true)
    expect(counted[0]?.received).toBe(0)
    expect(counted.at(-1)?.received).toBe(total)
    expect(events.events.length).toBeLessThan(100)
  })

  it('a cancel during the swap puts the pack back', async () => {
    const { game, data } = await installed(false)
    const abort = new AbortController()
    const rename: FsOps['rename'] = async (a, b) => {
      await defaultOps.rename(a, b)
      abort.abort()
    }
    await expect(move(game, data, true, { signal: abort.signal, ops: { rename } })).rejects.toThrow('Cancelled')
    expect(inside(game)).toEqual(v1.files)
    expect(outside(game)).toEqual({})
  })
})

describe('what else touches a pack', () => {
  it("removing it removes its clips, and nothing else in Sound", async () => {
    const { game, data } = await installed()
    write(path.join(game.root, 'Sound', 'mine.ogg'), 'mine')
    write(path.join(outsideRoot(game), 'Other', 'a.ogg'), 'other')
    await uninstallProduct(game, product, ctx(data))
    expect(fs.existsSync(path.join(game.addOnsPath, PACK))).toBe(false)
    expect(filesIn(path.join(game.root, 'Sound'))).toEqual({ 'mine.ogg': 'mine', 'Spoken/Other/a.ogg': 'other' })
  })

  it("a zip's pack replaces it whole, so no old clip plays in place of a new one", async () => {
    const { game, data } = await installed()
    const zip = await yazlZip([{ name: `${PACK}/${TOC}`, data: toc(PACK, '9.0.0') }, { name: `${PACK}/Sounds/2.ogg`, data: 'zip' }])
    const s = await startServer((req, res) => serveBuffer(req, res, zip))
    servers.push(s)
    await installProduct(game, product, release(product.id, '9.0.0', zip, s.url), ctx(data))
    expect(inside(game)['Sounds/2.ogg']).toBe('zip')
    expect(outside(game)).toEqual({})
  })

  it('a contributor zip holds the clips kept outside', async () => {
    const { game } = await installed()
    const dest = path.join(tmpDir(), 'p.zip')
    await zipFolder(game.addOnsPath, PACK, dest, new AbortController().signal, { outside: path.join(outsideRoot(game), PACK) })
    const names = await new Promise<string[]>((resolve, reject) =>
      yauzl.open(dest, (err, zf) => {
        if (err || !zf) return reject(err)
        const out: string[] = []
        zf.on('entry', (e: yauzl.Entry) => out.push(e.fileName))
        zf.on('end', () => resolve(out.sort()))
      })
    )
    expect(names).toEqual(Object.keys(v1.files).map((f) => `${PACK}/${f}`).sort())
  })

  it("a contributor zip takes nothing from outside once AddOns has clips of its own", async () => {
    const { game } = await installed()
    write(path.join(game.addOnsPath, PACK, 'Sounds', '1', '01.ogg'), 'theirs')
    const dest = path.join(tmpDir(), 'p.zip')
    const options = { outside: path.join(outsideRoot(game), PACK), expected: Object.keys(v1.files) }
    await expect(zipFolder(game.addOnsPath, PACK, dest, new AbortController().signal, options)).rejects.toThrow('(1)')
  })

  it('a leftover backup of an earlier swap does not stop the next', async () => {
    const { game } = await installed()
    write(path.join(outsideWorkDir(game), 'backup', product.id, PACK, 'old.ogg'), 'old')
    await applyChanges(game, product.id, [{ folder: PACK, outside: true }], defaultOps)
    expect(outside(game)).toEqual({})
  })
})

describe('the switch', () => {
  /** With `after`, the Manager started again on the same game and data folder. */
  async function setup(spoken: string, options: { running?: () => boolean; releases?: unknown[]; ops?: Partial<FsOps>; after?: { game: GameInstall; data: string } } = {}) {
    const game = options.after?.game ?? (await makeGame(tmpDir()))
    const data = options.after?.data ?? tmpDir()
    if (!options.after) write(path.join(game.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', spoken))
    const s = await serveChannel(channelFixture(keys, [v1]))
    servers.push(s)
    const sent: JobProgress[] = []
    const fetchImpl = (async (url: string, init?: RequestInit) =>
      String(url).startsWith('https://api.github.com/') ? new Response(JSON.stringify(options.releases ?? []), { headers: { 'content-type': 'application/json' } }) : fetch(url, init)) as unknown as typeof fetch
    const svc = new ManagerService({
      dataPath: data, appVersion: '0.1.0', send: (c, p) => c === CHANNELS.jobProgress && sent.push(p as JobProgress), fetchImpl,
      ...(options.ops ? { ops: options.ops } : {}), autoPaths: [game.root], isRunning: async () => options.running?.() ?? false, backoffMs: 1, packsBaseUrl: s.base, packsPublicKey: keys.publicKey
    })
    await svc.init()
    await svc.refreshCatalog(true)
    const ended = async (id: string): Promise<JobProgress> => {
      for (;;) {
        const last = sent.filter((p) => p.jobId === id).at(-1)
        if (last && ['done', 'error', 'cancelled'].includes(last.phase)) return last
        await new Promise((r) => setTimeout(r, 5))
      }
    }
    return { game, data, svc, sent, ended }
  }
  type Run = Awaited<ReturnType<typeof setup>>

  function holdLane({ svc, game }: Run): () => void {
    let free!: () => void
    const gate = new Promise<void>((r) => (free = r))
    svc.jobs.enqueue({ gameId: game.id, lane: folderKey(game.addOnsPath), productId: 'spoken', action: 'install', run: () => gate })
    return free
  }

  /** File operations that stop at the first rename after `arm()`, until `free()`. */
  function heldRename() {
    let armed = false
    let free!: () => void
    let reached!: () => void
    const gate = new Promise<void>((r) => (free = r))
    const moving = new Promise<void>((r) => (reached = r))
    const ops: Partial<FsOps> = {
      rename: async (from, to) => {
        if (armed) {
          reached()
          await gate
        }
        await defaultOps.rename(from, to)
      }
    }
    return { ops, arm: () => (armed = true), free: () => free(), moving }
  }

  const withPack = async (options: Parameters<typeof setup>[1] = {}): Promise<Run> => {
    const run = await setup('3.17.0', options)
    expect((await run.ended(run.svc.install(run.game.id, product.id))).phase).toBe('done')
    return run
  }
  const restart = (run: Run, options: Parameters<typeof setup>[1] = {}): Promise<Run> => setup('', { ...options, after: run })
  const moveOf = (run: Run): JobProgress | undefined => run.sent.find((p) => p.action === 'move')
  const idle = async (run: Run): Promise<void> => {
    while (run.svc.jobs.active().length > 0) await new Promise((r) => setTimeout(r, 5))
  }
  const position = async (run: Run) => {
    const { on, wanted } = await run.svc.audioOutside(run.game.id)
    return { on, wanted }
  }

  it('is offered from the first Spoken that finds the clips', async () => {
    const old = await setup('3.16.0')
    expect(await old.svc.audioOutside(old.game.id)).toEqual({ on: false, wanted: null, blocked: 'Needs Spoken 3.17.0 or newer. This game has 3.16.0.', linked: null, left: [] })
    expect((await old.ended(await old.svc.setAudioOutside(old.game.id, true))).phase).toBe('error')
    const now = await setup('3.17.0')
    expect(await now.svc.audioOutside(now.game.id)).toEqual({ on: false, wanted: null, blocked: null, linked: null, left: [] })
  })

  it('names a pack another addon manager installed, which moves once the manager installs it', async () => {
    const { game, svc, ended } = await setup('3.17.0')
    write(path.join(game.addOnsPath, PACK, TOC), toc(PACK, '1.0.0'))
    write(path.join(game.addOnsPath, PACK, 'Sounds', '1', '01.ogg'), 'theirs')
    expect((await ended(await svc.setAudioOutside(game.id, true))).phase).toBe('done')
    expect(outside(game)).toEqual({})
    expect((await svc.audioOutside(game.id)).left).toEqual([PACK])
    expect((await ended(svc.install(game.id, product.id))).phase).toBe('done')
    expect(outside(game)).toEqual(CLIPS)
    expect((await svc.audioOutside(game.id)).left).toEqual([])
  })

  it.each(['AddOns', 'Interface'])('is offered with a linked %s folder, named so the window can warn, and moves there and back', async (name) => {
    const { game, svc, ended } = await withPack()
    expect((await svc.audioOutside(game.id)).linked).toBeNull()
    const at = name === 'AddOns' ? game.addOnsPath : path.dirname(game.addOnsPath)
    const real = path.join(tmpDir(), name)
    fs.renameSync(at, real)
    fs.symlinkSync(real, at, 'junction')
    expect(await svc.audioOutside(game.id)).toMatchObject({ blocked: null, linked: name })
    expect((await ended(await svc.setAudioOutside(game.id, true))).phase).toBe('done')
    expect([inside(game), outside(game)]).toEqual([LUA, CLIPS])
    expect((await ended(await svc.setAudioOutside(game.id, false))).phase).toBe('done')
    expect([inside(game), outside(game)]).toEqual([v1.files, {}])
  })

  it('is not offered for a link into a git checkout', async () => {
    const { game, svc } = await setup('3.17.0')
    const checkout = tmpDir()
    write(path.join(checkout, '.git'), 'gitdir: elsewhere')
    fs.renameSync(game.addOnsPath, path.join(checkout, 'addons'))
    fs.symlinkSync(path.join(checkout, 'addons'), game.addOnsPath, 'junction')
    expect((await svc.audioOutside(game.id)).blocked).toContain('development checkout')
  })

  it('is not offered when a listed game reaches the same folder through a link', async () => {
    const { game, svc } = await setup('3.17.0')
    const other = path.join(tmpDir(), 'AddOns')
    fs.symlinkSync(game.addOnsPath, other, 'junction')
    const listed = svc.games[0]!
    svc.games = [listed, { ...listed, id: 'other', label: 'WoW: Retail', addOnsPath: other }]
    expect((await svc.audioOutside(game.id)).blocked).toContain('WoW: Retail')
  })

  it('says which other reason stops it', async () => {
    const bare = await setup('3.17.0')
    fs.rmSync(path.join(bare.game.addOnsPath, 'Spoken'), { recursive: true })
    expect((await bare.svc.audioOutside(bare.game.id)).blocked).toBe('Needs Spoken 3.17.0 or newer. It is not installed on this game.')

    const { game, svc } = await setup('3.17.0')
    const listed = svc.games[0]!
    svc.games = [{ ...listed, writable: false }]
    expect((await svc.audioOutside(game.id)).blocked).toContain(`cannot write to ${game.addOnsPath}`)
    svc.games = [listed, { ...listed, id: 'other', label: 'WoW: Retail' }]
    expect((await svc.audioOutside(game.id)).blocked).toContain('WoW: Retail')
  })

  it('shows the position asked for while the move waits, and installs meanwhile stay in AddOns', async () => {
    const run = await withPack()
    const free = holdLane(run)
    const id = await run.svc.setAudioOutside(run.game.id, true)
    expect(await position(run)).toEqual({ on: false, wanted: true })
    expect(loadState(run.data).audioOutside).toEqual([])
    free()
    await run.ended(id)
    await idle(run)
    expect(await position(run)).toEqual({ on: true, wanted: null })
  })

  it('goes back and forgets the move when it fails', async () => {
    let failing = false
    const run = await withPack({ ops: { rename: async (a, b) => (failing ? Promise.reject(new Error('busy')) : defaultOps.rename(a, b)) } })
    failing = true
    expect((await run.ended(await run.svc.setAudioOutside(run.game.id, true))).phase).toBe('error')
    await idle(run)
    expect(await position(run)).toEqual({ on: false, wanted: null })
    const again = await restart(run)
    expect(moveOf(again)).toBeUndefined()
  })

  it('a quit while the move waits starts it again at the next start', async () => {
    const run = await withPack()
    const free = holdLane(run)
    await run.svc.setAudioOutside(run.game.id, true)
    const quit = run.svc.quit()
    free()
    await quit
    expect(inside(run.game)).toEqual(v1.files)
    const again = await restart(run)
    await idle(again)
    expect(outside(run.game)).toEqual(CLIPS)
    expect(await position(again)).toEqual({ on: true, wanted: null })
    expect(moveOf(await restart(run))).toBeUndefined()
  })

  it('a quit during the move puts the files back and starts it again at the next start', async () => {
    const hold = heldRename()
    const run = await withPack({ ops: hold.ops })
    hold.arm()
    await run.svc.setAudioOutside(run.game.id, true)
    await hold.moving
    const quit = run.svc.quit()
    hold.free()
    await quit
    expect(inside(run.game)).toEqual(v1.files)
    expect(outside(run.game)).toEqual({})
    const again = await restart(run)
    await idle(again)
    expect(inside(run.game)).toEqual(LUA)
    expect(outside(run.game)).toEqual(CLIPS)
    expect(await position(again)).toEqual({ on: true, wanted: null })
  })

  it('a kill during the move starts it again at the next start', async () => {
    const hold = heldRename()
    const run = await withPack({ ops: hold.ops })
    hold.arm()
    await run.svc.setAudioOutside(run.game.id, true)
    await hold.moving
    const again = await restart(run)
    await idle(again)
    expect(outside(run.game)).toEqual(CLIPS)
    expect(await position(again)).toEqual({ on: true, wanted: null })
  })

  it('a crash between the move and saving the setting is settled at the next start', async () => {
    const run = await withPack()
    await moveVoiceFiles(run.game, { folders: [PACK], outside: true }, ctx(run.data))
    updateState(run.data, (s) => {
      s.audioOutsideWanted[run.game.id] = true
    })
    const again = await restart(run, { running: () => true })
    await idle(again)
    expect(await position(again)).toEqual({ on: true, wanted: null })
    expect(outside(run.game)).toEqual(CLIPS)
    expect(again.sent.at(-1)?.message).toContain('Restart the game')
  })

  it.each(['waiting', 'moving'])("the player's cancel while %s is not undone by a restart", async (when) => {
    const hold = heldRename()
    const run = await withPack({ ops: hold.ops })
    const free = when === 'waiting' ? holdLane(run) : () => hold.free()
    hold.arm()
    const id = await run.svc.setAudioOutside(run.game.id, true)
    if (when === 'moving') await hold.moving
    run.svc.cancel(id)
    expect(loadState(run.data).audioOutsideWanted).toEqual({})
    free()
    expect((await run.ended(id)).phase).toBe('cancelled')
    await idle(run)
    expect(await position(run)).toEqual({ on: false, wanted: null })
    expect(inside(run.game)).toEqual(v1.files)
    const again = await restart(run)
    expect(moveOf(again)).toBeUndefined()
    expect(inside(run.game)).toEqual(v1.files)
  })

  it('a move that is no longer possible is dropped at the next start, and the switch says why', async () => {
    const run = await withPack()
    const free = holdLane(run)
    await run.svc.setAudioOutside(run.game.id, true)
    const quit = run.svc.quit()
    free()
    await quit
    write(path.join(run.game.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', '3.16.0'))
    const again = await restart(run)
    expect(moveOf(again)).toBeUndefined()
    expect(loadState(run.data).audioOutsideWanted).toEqual({})
    expect(await again.svc.audioOutside(run.game.id)).toMatchObject({ on: false, wanted: null, blocked: expect.stringContaining('3.16.0') })
  })

  it('a move of a game that is gone is dropped at the next start', async () => {
    const run = await setup('3.17.0')
    updateState(run.data, (s) => {
      s.audioOutsideWanted.gone = true
    })
    const again = await restart(run)
    expect(moveOf(again)).toBeUndefined()
    expect(loadState(run.data).audioOutsideWanted).toEqual({})
  })

  it('a window opened after a resumed move still gets its restart message', async () => {
    const run = await withPack()
    updateState(run.data, (s) => {
      s.audioOutsideWanted[run.game.id] = true
    })
    const again = await restart(run, { running: () => true })
    await idle(again)
    expect(again.svc.snapshot().jobs).toEqual([expect.objectContaining({ action: 'move', phase: 'done', message: 'Voice files moved. Restart the game to hear them.' })])
  })

  it('a window opened while jobs run is told of them, and not of those that ended', async () => {
    const run = await withPack()
    expect(run.svc.snapshot().jobs).toEqual([])
    const free = holdLane(run)
    await run.svc.setAudioOutside(run.game.id, true)
    expect(run.svc.snapshot().jobs?.map((j) => [j.action, j.phase])).toEqual([['install', 'queued'], ['move', 'queued']])
    free()
    await idle(run)
  })

  it.each(['waiting', 'moving'])('the opposite request while %s wins', async (when) => {
    const hold = heldRename()
    const run = await withPack({ ops: hold.ops })
    const free = when === 'waiting' ? holdLane(run) : () => hold.free()
    hold.arm()
    const first = await run.svc.setAudioOutside(run.game.id, true)
    if (when === 'moving') await hold.moving
    expect(await run.svc.setAudioOutside(run.game.id, true)).toBe(first)
    const second = await run.svc.setAudioOutside(run.game.id, false)
    expect(second).not.toBe(first)
    expect(await position(run)).toEqual({ on: false, wanted: false })
    free()
    hold.free()
    expect((await run.ended(second)).phase).toBe('done')
    await idle(run)
    expect(inside(run.game)).toEqual(v1.files)
    expect(await position(run)).toEqual({ on: false, wanted: null })
    expect(loadState(run.data).audioOutsideWanted).toEqual({})
  })

  it('moves what is installed, holds for later installs, and moves back', async () => {
    const { game, svc, ended } = await setup('3.17.0')
    expect((await ended(svc.install(game.id, product.id))).phase).toBe('done')
    expect((await ended(await svc.setAudioOutside(game.id, true))).phase).toBe('done')
    expect(outside(game)).toEqual(CLIPS)
    expect((await svc.audioOutside(game.id)).on).toBe(true)
    expect((await svc.statuses(game.id)).find((s) => s.productId === product.id)?.state).toBe('up-to-date')

    await ended(svc.uninstall(game.id, product.id))
    expect(outside(game)).toEqual({})
    await ended(svc.install(game.id, product.id))
    expect(inside(game)).toEqual(LUA)
    expect(outside(game)).toEqual(CLIPS)

    expect((await ended(await svc.setAudioOutside(game.id, false))).phase).toBe('done')
    expect(inside(game)).toEqual(v1.files)
    expect((await svc.audioOutside(game.id)).on).toBe(false)
  })

  it('moves while the game runs, and says to restart it', async () => {
    let running = true
    const { game, svc, ended } = await setup('3.17.0', { running: () => running })
    await ended(svc.install(game.id, product.id))
    expect(await svc.gameRunning(game.id)).toBe(true)
    for (const on of [true, false]) {
      const last = await ended(await svc.setAudioOutside(game.id, on))
      expect(last).toMatchObject({ phase: 'done', message: 'Voice files moved. Restart the game to hear them.' })
      expect((await svc.audioOutside(game.id)).on).toBe(on)
      expect(outside(game)).toEqual(on ? CLIPS : {})
    }
    running = false
    expect((await ended(await svc.setAudioOutside(game.id, true))).message).toBeUndefined()
  })

  it('says nothing about a restart when no pack moved', async () => {
    const { game, svc, ended } = await setup('3.17.0', { running: () => true })
    const last = await ended(await svc.setAudioOutside(game.id, true))
    expect(last.phase).toBe('done')
    expect(last.message).toBeUndefined()
  })

  it('refuses to install a Spoken that would not find the clips', async () => {
    const asset = { name: 'Spoken-3.16.0.zip', size: 1, browser_download_url: 'https://example.invalid/s.zip' }
    const releases = [{ tag_name: 'spoken/v3.16.0', draft: false, prerelease: false, published_at: '2026-12-23T00:00:00Z', body: '', html_url: '', assets: [asset] }]
    const { game, svc, ended } = await setup('3.17.0', { releases })
    await ended(await svc.setAudioOutside(game.id, true))
    const res = await ended(svc.install(game.id, 'spoken', { version: '3.16.0' }))
    expect(res.phase).toBe('error')
    expect(res.message).toContain('3.17.0')
  })
})
