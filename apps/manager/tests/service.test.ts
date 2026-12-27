import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CHANNELS } from '../src/shared/api'
import type { Catalog, JobProgress } from '../src/shared/types'
import { describeFlavorFolder } from '../src/main/games'
import { folderKey } from '../src/main/guard'
import { ManagerService, UPDATE_CHECK_MS } from '../src/main/service'
import { loadSettings, loadState, saveState } from '../src/main/state'
import { makeGame, makeGameFolders, serveBuffer, sha256, startServer, tmpDir, toc, waitFor, write, yazlZip, type TestServer } from './helpers'

let server: TestServer | null = null
afterEach(async () => {
  await server?.close()
  server = null
})

async function setup(opts: { gate?: Promise<void> } = {}) {
  const base = tmpDir()
  const game = await makeGame(base)
  const zip = await yazlZip([
    { name: 'Spoken/Spoken.toc', data: toc('Spoken', '3.5.0') },
    { name: 'Spoken/Spoken.lua', data: 'x' }
  ])
  server = await startServer((req, res) => serveBuffer(req, res, zip))
  const downloads = server.url
  const releases = [
    {
      tag_name: 'spoken/v3.5.0',
      draft: false,
      prerelease: false,
      published_at: '2026-10-01T00:00:00Z',
      body: 'Notes',
      html_url: 'https://github.com/rusty-key/spoken-wow/releases/tag/spoken/v3.5.0',
      assets: [{ name: 'Spoken-3.5.0.zip', size: zip.length, browser_download_url: `${server.url}/Spoken-3.5.0.zip`, digest: `sha256:${sha256(zip)}`, state: 'uploaded' }]
    },
    {
      tag_name: 'spoken/v3.6.0-beta.1',
      draft: false,
      prerelease: true,
      published_at: '2026-10-10T00:00:00Z',
      body: 'Beta',
      html_url: '',
      assets: [{ name: 'Spoken-3.6.0-beta.1.zip', size: 1, browser_download_url: `${server.url}/nope.zip` }]
    }
  ]
  let githubCalls = 0
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    if (String(url).startsWith('https://api.github.com/')) {
      githubCalls++
      return new Response(JSON.stringify(releases), { status: 200, headers: { etag: '"x"', 'content-type': 'application/json' } })
    }
    if (opts.gate && String(url).startsWith(downloads)) await opts.gate
    return fetch(url, init)
  }) as unknown as typeof fetch
  const sent: { channel: string; payload: unknown }[] = []
  const data = tmpDir()
  const svc = new ManagerService({
    dataPath: data,
    appVersion: '0.1.0',
    packsBaseUrl: 'http://127.0.0.1:9/',
    send: (channel, payload) => sent.push({ channel, payload }),
    fetchImpl,
    autoPaths: [game.root],
    isRunning: async () => false,
    backoffMs: 1
  })
  await svc.init()
  return { svc, game, sent, data, githubCalls: () => githubCalls }
}

const jobsFor = (sent: { channel: string; payload: unknown }[], productId: string): JobProgress[] =>
  sent.filter((s) => s.channel === CHANNELS.jobProgress && (s.payload as JobProgress).productId === productId).map((s) => s.payload as JobProgress)

describe('ManagerService', () => {
  it('scans, refreshes the catalog, reports statuses, installs and removes', async () => {
    const { svc, game, sent, data } = await setup()
    expect(svc.snapshot().games.map((g) => g.id)).toEqual([game.id])
    expect(svc.snapshot().dataPath).toBe(data)
    expect(sent.some((s) => s.channel === CHANNELS.gamesChanged)).toBe(true)

    const cat: Catalog = await svc.refreshCatalog(true)
    expect(cat.offline).toBe(false)
    expect(cat.releases.spoken!.map((r) => r.version)).toEqual(['3.6.0-beta.1', '3.5.0'])
    expect(sent.some((s) => s.channel === CHANNELS.catalogChanged)).toBe(true)
    expect(fs.existsSync(path.join(data, 'catalog.json'))).toBe(true)

    let spoken = (await svc.statuses(game.id)).find((s) => s.productId === 'spoken')!
    expect(spoken).toMatchObject({ state: 'not-installed', latest: { version: '3.5.0' } })

    const job = svc.install(game.id, 'spoken')
    const end = await waitFor(sent, job)
    expect(end).toMatchObject({ phase: 'done', version: '3.5.0', action: 'install' })

    spoken = (await svc.statuses(game.id)).find((s) => s.productId === 'spoken')!
    expect(spoken).toMatchObject({ state: 'up-to-date', installedVersion: '3.5.0', installedFolders: ['Spoken'] })

    const gone = await waitFor(sent, svc.uninstall(game.id, 'spoken'))
    expect(gone.phase).toBe('done')
    expect((await svc.statuses(game.id)).find((s) => s.productId === 'spoken')!.state).toBe('not-installed')
  })

  it('does not ask GitHub again within the cache window unless forced', async () => {
    const { svc, githubCalls } = await setup()
    await svc.refreshCatalog(true)
    await svc.refreshCatalog()
    await svc.refreshCatalog(false)
    expect(githubCalls()).toBe(1)
    await svc.refreshCatalog(true)
    expect(githubCalls()).toBe(2)
  })

  it('runs the background check at once and every 30 minutes', async () => {
    const { svc } = await setup()
    const check = vi.spyOn(svc, 'backgroundCheck').mockResolvedValue()
    vi.useFakeTimers()
    try {
      svc.startPeriodicRefresh()
      expect(check).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_MS)
      expect(check).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('checks nothing in the background with update checks and automatic updates off', async () => {
    const { svc, githubCalls } = await setup()
    svc.setSettings({ checkOnStart: false, autoUpdateContent: false })
    await svc.backgroundCheck()
    expect(githubCalls()).toBe(0)
  })

  describe('automatic content updates', () => {
    const spokenJobs = (sent: { channel: string; payload: unknown }[]) => jobsFor(sent, 'spoken')
    const oldSpoken = (dir: string) => write(path.join(dir, 'Spoken.toc'), toc('Spoken', '3.4.0'))

    it('updates installed official content after a release check', async () => {
      const { svc, game, sent } = await setup()
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))

      svc.setSettings({ autoUpdateContent: true })
      await svc.refreshCatalog(true)

      const job = spokenJobs(sent)[0]!.jobId
      expect((await waitFor(sent, job)).phase).toBe('done')
      expect((await svc.statuses(game.id)).find((s) => s.productId === 'spoken')).toMatchObject({
        state: 'up-to-date',
        installedVersion: '3.5.0'
      })
    })

    it('updates when turned on with a catalog already loaded', async () => {
      const { svc, game, sent } = await setup()
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))
      await svc.refreshCatalog(true)
      expect(spokenJobs(sent)).toHaveLength(0)

      svc.setSettings({ autoUpdateContent: true })
      await vi.waitFor(() => expect(spokenJobs(sent)).not.toHaveLength(0))
      expect((await waitFor(sent, spokenJobs(sent)[0]!.jobId)).phase).toBe('done')
    })

    it('does nothing while the setting is off', async () => {
      const { svc, game, sent } = await setup()
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))
      await svc.refreshCatalog(true)
      await svc.autoUpdate()
      expect(spokenJobs(sent)).toHaveLength(0)
    })

    it('leaves a Spoken on Retail it did not install, until the player updates it', async () => {
      const { svc, sent } = await setup()
      const retail = (await svc.addGame(makeGameFolders(tmpDir(), { flavorFolder: '_retail_', product: 'wow' }))).game!
      const folder = path.join(retail.addOnsPath, 'Spoken')
      oldSpoken(folder)
      svc.setSettings({ autoUpdateContent: true })
      await svc.refreshCatalog(true)
      await svc.autoUpdate()
      expect(spokenJobs(sent)).toHaveLength(0)

      expect((await waitFor(sent, svc.install(retail.id, 'spoken'))).phase).toBe('done')
      const before = spokenJobs(sent).length
      oldSpoken(folder)
      await svc.autoUpdate()
      expect(spokenJobs(sent).length).toBeGreaterThan(before)
      await vi.waitFor(() => expect(svc.jobs.active()).toHaveLength(0))
    })

    it('leaves a linked folder alone', async () => {
      const { svc, game, sent } = await setup()
      const checkout = path.join(tmpDir(), 'Spoken')
      oldSpoken(checkout)
      fs.symlinkSync(checkout, path.join(game.addOnsPath, 'Spoken'), 'dir')
      svc.setSettings({ autoUpdateContent: true })
      await svc.refreshCatalog(true)
      await svc.autoUpdate()
      expect(spokenJobs(sent)).toHaveLength(0)
    })

    it('leaves a version the player picked', async () => {
      const { svc, game, sent, data } = await setup()
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))
      saveState(data, {
        version: 1,
        manualGames: [],
        hiddenGames: [], audioOutside: [], audioOutsideWanted: {},
        installs: { [game.id]: { spoken: { version: '3.4.0', folders: ['Spoken'], installedAt: '', tag: 'spoken/v3.4.0', pinned: true } } }
      })
      svc.setSettings({ autoUpdateContent: true })
      await svc.refreshCatalog(true)
      await svc.autoUpdate()
      expect(spokenJobs(sent)).toHaveLength(0)
    })

    describe('with two games sharing one AddOns folder', () => {
      const sharedSetup = async (opts: Parameters<typeof setup>[0] = {}) => {
        const s = await setup(opts)
        const other = path.join(path.dirname(s.game.root), s.game.flavorFolder === '_anniversary_' ? '_classic_era_' : '_anniversary_')
        fs.mkdirSync(path.join(other, 'Interface'), { recursive: true })
        fs.symlinkSync(s.game.addOnsPath, path.join(other, 'Interface', 'AddOns'), 'junction')
        const second = (await describeFlavorFolder(other, 'manual'))!
        s.svc.games = [s.game, second]
        oldSpoken(path.join(s.game.addOnsPath, 'Spoken'))
        const pin = (version: string) =>
          saveState(s.data, {
            version: 1,
            manualGames: [],
            hiddenGames: [], audioOutside: [], audioOutsideWanted: {},
            installs: { [second.id]: { spoken: { version, folders: ['Spoken'], installedAt: '', tag: `spoken/v${version}`, pinned: true } } }
          })
        return { ...s, second, pin }
      }

      it('updates the folder once', async () => {
        const { svc, sent } = await sharedSetup()
        svc.setSettings({ autoUpdateContent: true })
        await svc.refreshCatalog(true)
        const ids = new Set(spokenJobs(sent).map((j) => j.jobId))
        expect(ids.size).toBe(1)
        expect((await waitFor(sent, [...ids][0]!)).phase).toBe('done')
      })

      it('leaves a version picked on either game', async () => {
        const { svc, sent, pin } = await sharedSetup()
        pin('3.4.0')
        svc.setSettings({ autoUpdateContent: true })
        await svc.refreshCatalog(true)
        await svc.autoUpdate()
        expect(spokenJobs(sent)).toHaveLength(0)
      })

      it.each([
        ['install', '3.4.0', false],
        ['repair', '3.5.0', true],
        ['uninstall', '3.4.0', false]
      ])('after %s on the other game, a picked %s stays picked: %s', async (action, picked, stays) => {
        const { svc, game, sent, data, second, pin } = await sharedSetup()
        await svc.refreshCatalog(true)
        if (action === 'repair') write(path.join(game.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', '3.5.0'))
        pin(picked)
        const job = action === 'uninstall' ? svc.uninstall(game.id, 'spoken') : svc.install(game.id, 'spoken', { repair: action === 'repair' })
        expect((await waitFor(sent, job)).phase).toBe('done')
        await vi.waitFor(() => expect(loadState(data).installs[second.id]!.spoken!.pinned === true).toBe(stays))
      })

      it('queues nothing while the player installs through the other game', async () => {
        let open!: () => void
        const gate = new Promise<void>((resolve) => (open = resolve))
        const { svc, sent, second } = await sharedSetup({ gate })
        await svc.refreshCatalog(true)
        const mine = svc.install(second.id, 'spoken', { version: '3.5.0' })
        svc.setSettings({ autoUpdateContent: true })
        await svc.autoUpdate()
        open()
        expect((await waitFor(sent, mine)).phase).toBe('done')
        expect(new Set(spokenJobs(sent).map((j) => j.jobId))).toEqual(new Set([mine]))
      })
    })

    it('pins only a version older than the newest', async () => {
      const { svc, game, sent, data } = await setup()
      await svc.refreshCatalog(true)
      expect((await waitFor(sent, svc.install(game.id, 'spoken', { version: '3.5.0' }))).phase).toBe('done')
      const state = JSON.parse(fs.readFileSync(path.join(data, 'state.json'), 'utf8'))
      expect(state.installs[game.id].spoken.pinned).toBeUndefined()
    })

    it('keeps a cancelled update skipped, background checks included, until the player checks by hand', async () => {
      let open!: () => void
      const gate = new Promise<void>((resolve) => (open = resolve))
      const { svc, game, sent } = await setup({ gate })
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))
      svc.setSettings({ checkOnStart: false, autoUpdateContent: true })
      await svc.refreshCatalog(true)

      const first = spokenJobs(sent)[0]!.jobId
      svc.jobs.cancel(first)
      open()
      expect((await waitFor(sent, first)).phase).toBe('cancelled')

      svc.setSettings({ lastGameId: game.id })
      await svc.refreshCatalog(false)
      await svc.autoUpdate()
      await svc.backgroundCheck()
      expect(new Set(spokenJobs(sent).map((p) => p.jobId))).toEqual(new Set([first]))

      await svc.refreshCatalog(true)
      await svc.autoUpdate()
      const again = spokenJobs(sent).find((p) => p.jobId !== first)
      expect(again).toBeDefined()
      expect((await waitFor(sent, again!.jobId)).phase).toBe('done')
    })

    it('updates after a background check that joins a refresh already running', async () => {
      const { svc, game, sent } = await setup()
      oldSpoken(path.join(game.addOnsPath, 'Spoken'))
      svc.setSettings({ checkOnStart: false, autoUpdateContent: true })
      await svc.ready
      const running = svc.refreshCatalog(false)
      await svc.backgroundCheck()
      await running
      const job = spokenJobs(sent)[0]!.jobId
      expect((await waitFor(sent, job)).phase).toBe('done')
    })
  })

  it('turns "no release yet" and an unknown version into an error job, not a rejection', async () => {
    const { svc, game, sent } = await setup()
    const none = await waitFor(sent, svc.install(game.id, 'spoken'))
    expect(none.phase).toBe('error')
    expect(none.message).toMatch(/list of releases has not been loaded/)

    await svc.refreshCatalog(true)
    const missing = await waitFor(sent, svc.install(game.id, 'spoken', { version: '0.0.1' }))
    expect(missing).toMatchObject({ phase: 'error', message: 'Version 0.0.1 of Spoken is not in the list of releases.' })
    const noPack = await waitFor(sent, svc.install(game.id, 'places-audio'))
    expect(noPack.message).toBe('There is no release of Places voices to install yet.')
  })

  it('can install a named version, including a pre-release the list does not offer by default', async () => {
    const { svc, game, sent } = await setup()
    await svc.refreshCatalog(true)
    const job = svc.install(game.id, 'spoken', { version: '3.5.0' })
    expect((await waitFor(sent, job)).phase).toBe('done')
  })

  it('rejects unknown games and products', async () => {
    const { svc, game } = await setup()
    expect(() => svc.install('nope', 'spoken')).toThrow(/Unknown game/)
    expect(() => svc.install(game.id, 'nope')).toThrow(/Unknown product/)
    await expect(svc.statuses('nope')).rejects.toThrow(/Unknown game/)
  })

  it('keeps the last catalog and says offline when GitHub cannot be reached', async () => {
    const { svc, data } = await setup()
    await svc.refreshCatalog(true)
    const down = new ManagerService({
      dataPath: data,
      appVersion: '0.1.0',
      packsBaseUrl: 'http://127.0.0.1:9/',
      send: () => undefined,
      fetchImpl: (async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch,
      autoPaths: []
    })
    expect(Object.keys(down.catalog.releases)).toEqual(['spoken'])
    const cat = await down.refreshCatalog(true)
    expect(cat.offline).toBe(true)
    expect(cat.error).toMatch(/Could not reach GitHub/)
    expect(cat.releases.spoken).toHaveLength(2)
  })

  it('Remove stops what is running and waiting for the game, but not a removal of Spoken', async () => {
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    const { svc, game, sent } = await setup({ gate })
    await svc.refreshCatalog(true)
    const running = svc.install(game.id, 'spoken')
    const waiting = svc.jobs.enqueue({ gameId: game.id, lane: folderKey(game.addOnsPath), productId: 'other', action: 'install', run: async () => undefined })
    const uninstall = svc.uninstall(game.id, 'spoken')
    svc.removeGame(game.id)
    open()
    expect((await waitFor(sent, running)).phase).toBe('cancelled')
    expect((await waitFor(sent, waiting)).phase).toBe('cancelled')
    expect((await waitFor(sent, uninstall)).phase).toBe('done')
    expect(fs.existsSync(path.join(game.addOnsPath, 'Spoken'))).toBe(false)
  })

  it('a game removed during a scan stays off the list', async () => {
    const { svc, game } = await setup()
    const scan = svc.scan()
    svc.removeGame(game.id)
    expect(await scan).toEqual([])
    expect(svc.games).toEqual([])
  })

  it('adding another path to a listed game answers with the listed one', async () => {
    const { svc, game } = await setup()
    const link = path.join(tmpDir(), path.basename(game.root))
    fs.symlinkSync(game.root, link, 'junction')
    expect((await svc.addGame(link)).game?.id).toBe(game.id)
    expect(svc.games.map((g) => g.id)).toEqual([game.id])
  })

  it('adds and removes games and validates settings', async () => {
    const { svc, game } = await setup()
    const other = await makeGame(tmpDir(), { flavorFolder: '_anniversary_', product: 'wow_anniversary' })
    const res = await svc.addGame(other.root)
    expect(res.game?.id).toBe(other.id)
    expect(svc.games).toHaveLength(2)
    expect((await svc.addGame(tmpDir())).error).toMatch(/does not look like a World of Warcraft folder/)

    svc.setSettings({ lastGameId: other.id })
    expect(svc.removeGame(other.id).map((g) => g.id)).toEqual([game.id])
    expect(svc.settings.lastGameId).toBe('')

    expect(() => svc.setSettings({ downloadsPath: 'relative\path' })).toThrow(/full folder path/)
    const s = svc.setSettings({ includePrereleases: true, voiceLanguage: 'deDE' })
    expect(s).toMatchObject({ includePrereleases: true, downloadsPath: '', voiceLanguage: 'deDE' })
    expect(loadSettings(svc.dataPath).voiceLanguage).toBe('deDE')
    svc.setSettings({ voiceAuthors: { deDE: 'stimmen' } })
    expect(new ManagerService({ dataPath: svc.dataPath, appVersion: '0.1.0', send: () => undefined }).settings.voiceAuthors).toEqual({ deDE: 'stimmen' })
    const abs = path.join(tmpDir(), 'dl')
    expect(svc.setSettings({ downloadsPath: abs }).downloadsPath).toBe(abs)
    expect(svc.downloadsPath()).toBe(abs)
  })

  it('never lists or adds a game Spoken does not run on; the install guard still refuses one that slipped in', async () => {
    const { svc, game, sent } = await setup()
    await svc.refreshCatalog(true)
    const ptr = makeGameFolders(tmpDir(), { flavorFolder: '_ptr_', product: 'wowt' })
    const added = await svc.addGame(ptr)
    expect(added.game).toBeUndefined()
    expect(added.error).toBe('Spoken runs on WoW: Forever, Classic Era, Anniversary and Retail. _ptr_ is not one of them.')
    expect(svc.games.map((g) => g.id)).toEqual([game.id])

    // A second line of defence: a game of another flavor placed in the list is refused by install and uninstall.
    const odd = { ...game, id: 'oddgame00001', flavor: 'ptr' as never, flavorFolder: '_ptr_' }
    svc.games.push(odd)
    const refused = 'Spoken runs on WoW: Forever, Classic Era, Anniversary and Retail. _ptr_ is not one of them.'
    expect(await waitFor(sent, svc.install(odd.id, 'spoken'))).toMatchObject({ phase: 'error', message: refused })
    expect(await waitFor(sent, svc.uninstall(odd.id, 'spoken'))).toMatchObject({ phase: 'error', message: refused })
  })

  it('treats Forever, Classic Era, Anniversary and Retail as supported', async () => {
    const { svc } = await setup()
    await svc.refreshCatalog(true)
    for (const [folder, product] of [['_classic_era_', 'wow_classic_era'], ['_anniversary_', 'wow_anniversary'], ['_retail_', 'wow']] as const) {
      const g = await makeGame(tmpDir(), { flavorFolder: folder, product })
      const res = await svc.addGame(g.root)
      const spoken = (await svc.statuses(res.game!.id)).find((s) => s.productId === 'spoken')!
      expect(spoken.blockedReason).toBeUndefined()
      expect(spoken.state).toBe('not-installed')
    }
  })

  it('installs, updates and removes Spoken on Retail', async () => {
    const { svc, sent } = await setup()
    await svc.refreshCatalog(true)
    const retail = (await svc.addGame(makeGameFolders(tmpDir(), { flavorFolder: '_retail_', product: 'wow', version: '12.1.7.71586' }))).game!
    const spoken = async () => (await svc.statuses(retail.id)).find((s) => s.productId === 'spoken')!
    write(path.join(retail.addOnsPath, 'Spoken', 'Spoken.toc'), toc('Spoken', '3.4.0'))
    expect((await spoken()).state).toBe('update-available')
    expect((await waitFor(sent, svc.install(retail.id, 'spoken'))).phase).toBe('done')
    expect(await spoken()).toMatchObject({ state: 'up-to-date', installedVersion: '3.5.0' })
    expect((await waitFor(sent, svc.uninstall(retail.id, 'spoken'))).phase).toBe('done')
    expect((await spoken()).state).toBe('not-installed')
  })
})
