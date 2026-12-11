import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagerApi } from '../src/shared/api'

const invoke = vi.fn()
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
  await import('../src-tauri/entry')
  return window.manager!
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
  vi.resetModules()
})

describe('Tauri preview', () => {
  it.each([
    ['X11 Linux', 'linux', '/home/hello/.config/Spoken Manager'],
    ['Macintosh', 'darwin', '/Users/hello/Library/Application Support/Spoken Manager'],
    ['Windows NT', 'win32', 'C:\\Users\\hello\\AppData\\Roaming\\Spoken Manager']
  ])('uses the %s platform for the title bar and sample settings folder', async (agent, platform, dataPath) => {
    const manager = await launch(agent)
    expect(await manager.snapshot()).toMatchObject({ platform, dataPath })
  })

  it('keeps the tray setting off when native tray creation fails', async () => {
    const manager = await launch('Windows NT')
    invoke.mockRejectedValueOnce(new Error('No tray'))
    await expect(manager.setSettings({ minimizeToTray: true })).rejects.toThrow('No tray')
    expect(invoke).toHaveBeenCalledWith('set_preview_tray', { enabled: true })
    expect((await manager.snapshot()).settings.minimizeToTray).toBe(false)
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
