import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createMockApi } from '../src/renderer/src/mock/api'
import type { ManagerApi } from '../src/shared/api'
import type { Catalog, CatalogUpdate, CommunityCatalog, GameInstall, ProductStatus, Snapshot } from '../src/shared/types'
import { LANGUAGES, PRODUCTS, SPOKEN_FOLDERS } from '../src/shared/products'

const nativeWindow = getCurrentWindow()
const platform = navigator.userAgent.includes('Macintosh') ? 'darwin'
  : navigator.userAgent.includes('Windows') ? 'win32'
    : 'linux'
const sample = createMockApi(platform, {
  scan: () => invoke<GameInstall[]>('scan_games'),
  pick: () => invoke<string | null>('pick_folder'),
  add: (path) => invoke<GameInstall[]>('add_game', { path }),
  remove: (id) => invoke<void>('remove_game', { id })
}, {
  load: () => invoke<Pick<Snapshot, 'dataPath'> & { settings: unknown }>('load_preferences'),
  save: (settings) => invoke<void>('save_preferences', { settings })
})

const community: CommunityCatalog = { fetchedAt: null, offline: false, packs: [] }
const catalogProducts = PRODUCTS.map(({ id, tagPrefix, assetPattern, legacy }) => ({ id, tagPrefix, assetPattern, legacy }))
const productFolders = PRODUCTS.map(({ id, folders, legacy }) => ({
  id, current: folders ?? SPOKEN_FOLDERS, legacy: legacy?.folders ?? [], requireAll: (folders?.length ?? 0) > 1
}))
const catalogListeners = new Set<(update: CatalogUpdate) => void>()
let includePrereleases = false
let checkedOnStart = false

async function refreshCatalog(force = false): Promise<Catalog> {
  return invoke<Catalog>('refresh_catalog', { products: catalogProducts, force })
}

async function unavailable(): Promise<never> {
  throw new Error('This Tauri preview can only read installed addons and voice packs.')
}

const manager: ManagerApi = {
  ...sample,
  async snapshot() {
    const snapshot = await sample.snapshot()
    includePrereleases = snapshot.settings.includePrereleases
    const catalog = await invoke<Catalog>('load_catalog', { products: catalogProducts })
    if (!checkedOnStart && snapshot.settings.checkOnStart) {
      checkedOnStart = true
      setTimeout(() => {
        void refreshCatalog().then((next) => {
          for (const listener of catalogListeners) listener({ catalog: next, products: PRODUCTS, languages: LANGUAGES })
        }).catch((error: unknown) => console.error('Could not refresh releases', error))
      }, 0)
    }
    return { ...snapshot, catalog, community, products: PRODUCTS, languages: LANGUAGES }
  },
  refreshCatalog,
  onCatalogChanged(listener) {
    catalogListeners.add(listener)
    return () => { catalogListeners.delete(listener) }
  },
  refreshCommunity: async () => community,
  statuses: (gameId) => invoke<ProductStatus[]>('product_statuses', { gameId, products: productFolders, includePrereleases }),
  async setSettings(patch) {
    const settings = await sample.setSettings(patch)
    includePrereleases = settings.includePrereleases
    return settings
  },
  install: unavailable,
  uninstall: unavailable,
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
