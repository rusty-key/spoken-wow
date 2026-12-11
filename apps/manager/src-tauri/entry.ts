import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createMockApi } from '../src/renderer/src/mock/api'
import type { ManagerApi } from '../src/shared/api'
import type { GameInstall } from '../src/shared/types'

const nativeWindow = getCurrentWindow()
const platform = navigator.userAgent.includes('Macintosh') ? 'darwin'
  : navigator.userAgent.includes('Windows') ? 'win32'
    : 'linux'
const sample = createMockApi(platform, {
  scan: () => invoke<GameInstall[]>('scan_games'),
  pick: () => invoke<string | null>('pick_folder'),
  add: (path) => invoke<GameInstall[]>('add_game', { path }),
  remove: (id) => invoke<void>('remove_game', { id })
})

const manager: ManagerApi = {
  ...sample,
  async setSettings(patch) {
    if (patch.minimizeToTray !== undefined) {
      await invoke('set_preview_tray', { enabled: patch.minimizeToTray })
    }
    return sample.setSettings(patch)
  },
  windowMinimize: () => invoke('minimize_preview'),
  windowToggleMaximize: () => nativeWindow.toggleMaximize(),
  windowClose: () => nativeWindow.close(),
  windowIsMaximized: () => nativeWindow.isMaximized(),
  onWindowMaximized(listener) {
    let active = true
    const unlisten = nativeWindow.onResized(async () => {
      const maximized = await nativeWindow.isMaximized().catch(() => undefined)
      if (active && maximized !== undefined) listener(maximized)
    })
    const report = (error: unknown) => console.error('Could not watch the preview window', error)
    void unlisten.catch(report)
    return () => {
      active = false
      void unlisten.then((stop) => stop()).catch(() => undefined)
    }
  }
}

window.manager = manager

document.addEventListener('mousedown', (event) => {
  const target = event.target
  if (event.button !== 0 || !(target instanceof Element) || !target.closest('.topbar')
    || target.closest('button, a, select, input, textarea')) return
  const action = event.detail === 2 ? nativeWindow.toggleMaximize() : nativeWindow.startDragging()
  void action.catch(() => undefined)
})

// A dropped file could navigate the WebView away from the local preview.
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => event.preventDefault(), true)

void import('../src/renderer/src/main')
