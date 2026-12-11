import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagerApi } from '../src/shared/api'
import type { GameInstall } from '../src/shared/types'

const invoke = vi.fn()
const emptyCatalog = { fetchedAt: null, offline: false, releases: {} }
const gameCalls = () => invoke.mock.calls.filter(([command]) => !['load_channel', 'refresh_channel', 'load_catalog', 'refresh_catalog'].includes(command))
const native = {
  toggleMaximize: vi.fn(),
  close: vi.fn(),
  isMaximized: vi.fn(),
  onResized: vi.fn()
}

vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => native }))
vi.mock('../src/renderer/src/main', () => ({}))

async function launch(userAgent: string): Promise<ManagerApi> {
  vi.stubGlobal('navigator', { userAgent })
  vi.stubGlobal('location', { search: '' })
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  invoke.mockImplementation(async (command) => {
    if (command === 'scan_games') return []
    if (command === 'load_preferences') return { dataPath: '/preview-profile', settings: {} }
    if (command === 'product_statuses') return [{ productId: 'spoken', installedVersion: '9.8.7', state: 'unknown' }]
    if (command === 'load_catalog' || command === 'refresh_catalog') return emptyCatalog
    if (command === 'load_channel' || command === 'refresh_channel') return null
  })
  await import('../src-tauri/entry')
  return window.manager!
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.resetModules()
})

describe('Tauri preview', () => {
  const game: GameInstall = {
    id: 'real-game', root: '/games/WoW/_forever_', addOnsPath: '/games/WoW/_forever_/Interface/AddOns',
    flavorFolder: '_forever_', flavor: 'forever', product: 'wow_forever', label: 'WoW: Forever', source: 'auto', writable: true
  }

  it('uses native results for the initial snapshot and replaces them on rescan', async () => {
    const manager = await launch('X11 Linux')
    invoke.mockResolvedValueOnce([game])
    expect((await manager.snapshot()).games).toEqual([game])
    await expect(manager.statuses(game.id)).resolves.toEqual([
      { productId: 'spoken', installedVersion: '9.8.7', state: 'unknown' }
    ])
    expect(await manager.scanGames()).toEqual([])
    expect((await manager.snapshot()).games).toEqual([])
    expect(gameCalls()).toEqual([
      ['scan_games'], ['load_preferences'],
      ['product_statuses', { gameId: game.id, includePrereleases: false, products: expect.arrayContaining([expect.objectContaining({ id: 'spoken' })]) }],
      ['scan_games']
    ])
  })

  it('adds and removes the selected folder using native calls', async () => {
    const manager = await launch('X11 Linux')
    await manager.snapshot()
    const manual = { ...game, source: 'manual' }
    invoke.mockResolvedValueOnce(game.root).mockResolvedValueOnce([manual])
    expect(await manager.pickFolder()).toBe(game.root)
    expect(await manager.addGame(game.root)).toEqual({ game: manual })
    expect((await manager.snapshot()).games).toEqual([manual])
    expect(await manager.removeGame(game.id)).toEqual([])
    expect(gameCalls()).toEqual([
      ['scan_games'], ['load_preferences'], ['pick_folder'], ['add_game', { path: game.root }], ['remove_game', { id: game.id }]
    ])
  })

  it('loads the cached catalog and announces the native refresh', async () => {
    const manager = await launch('X11 Linux')
    const fresh = { ...emptyCatalog, fetchedAt: '2026-12-11T00:00:00Z' }
    invoke.mockImplementation(async (command) => {
      if (command === 'scan_games') return []
      if (command === 'load_preferences') return { dataPath: '/preview-profile', settings: {} }
      if (command === 'refresh_catalog') return fresh
      if (command === 'load_catalog') return emptyCatalog
      if (command === 'load_channel') return null
      if (command === 'refresh_channel') return {
        packs: { SpokenPlacesAudio_itIT: { lang: 'itIT', section: 'places', pack: null, team: null, authors: [] } },
        languages: { itIT: { name: 'Italian', native: 'Italiano' } }
      }
    })
    const listener = vi.fn()
    manager.onCatalogChanged(listener)
    expect((await manager.snapshot()).catalog).toEqual(emptyCatalog)
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      catalog: fresh,
      products: expect.arrayContaining([expect.objectContaining({ id: 'places-audio-itIT' })]),
      languages: expect.arrayContaining([{ code: 'itIT', name: 'Italiano' }])
    })))
  })

  it('reports a failed scan instead of substituting sample games', async () => {
    const manager = await launch('X11 Linux')
    invoke.mockRejectedValueOnce(new Error('Scan failed'))
    await expect(manager.snapshot()).rejects.toThrow('Scan failed')
    expect((await manager.snapshot()).games).toEqual([])
  })
  it.each([
    ['X11 Linux', 'linux'],
    ['Macintosh', 'darwin'],
    ['Windows NT', 'win32']
  ])('uses the %s platform for the title bar and shows the native data path', async (agent, platform) => {
    const manager = await launch(agent)
    expect(await manager.snapshot()).toMatchObject({ platform, dataPath: '/preview-profile' })
  })

  it('keeps the current settings when native save fails', async () => {
    const manager = await launch('Windows NT')
    await manager.snapshot()
    invoke.mockRejectedValueOnce(new Error('Could not save'))
    await expect(manager.setSettings({ minimizeToTray: true })).rejects.toThrow('Could not save')
    expect(invoke).toHaveBeenCalledWith('save_preferences', { settings: expect.objectContaining({ minimizeToTray: true }) })
    expect((await manager.snapshot()).settings.minimizeToTray).toBe(false)
    await expect(manager.setSettings({ minimizeToTray: true })).resolves.toMatchObject({ minimizeToTray: true })
  })

  it('merges saved preferences with defaults and serializes overlapping writes', async () => {
    const manager = await launch('X11 Linux')
    invoke.mockResolvedValueOnce([]).mockResolvedValueOnce({
      dataPath: '/preview-profile', settings: { uiLanguage: 'zhCN', checkOnStart: 'invalid' }
    })
    expect((await manager.snapshot()).settings).toMatchObject({ uiLanguage: 'zhCN', checkOnStart: true })
    await Promise.all([
      manager.setSettings({ lastGameId: game.id }),
      manager.setSettings({ minimizeToTray: true })
    ])
    const settings = expect.objectContaining({ uiLanguage: 'zhCN', lastGameId: game.id, minimizeToTray: true })
    expect(invoke).toHaveBeenLastCalledWith('save_preferences', { settings })
    expect((await manager.snapshot()).settings).toEqual(settings)
  })

  it('ignores a late resize after the controls unmount', async () => {
    const manager = await launch('X11 Linux')
    const stop = vi.fn()
    native.onResized.mockResolvedValue(stop)
    native.isMaximized.mockResolvedValue(true)
    const listener = vi.fn()
    const off = manager.onWindowMaximized(listener)
    const resize = native.onResized.mock.calls[0]![0]
    await resize()
    expect(listener).toHaveBeenCalledWith(true)
    const pending = resize()
    off()
    await pending
    expect(stop).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledOnce()
  })
})
