import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createMockApi } from '../src/renderer/src/mock/api'
import type { InstallOptions, ManagerApi } from '../src/shared/api'
import type { Catalog, CatalogUpdate, CommunityCatalog, GameInstall, JobProgress, Product, ProductStatus, Snapshot } from '../src/shared/types'
import { languagesFor, productsFor, SPOKEN_FOLDERS, type ChannelListing } from '../src/shared/products'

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
const catalogProducts = (products: Product[]) => products.map(({ id, tagPrefix, assetPattern, legacy, folders }) =>
  ({ id, tagPrefix, assetPattern, legacy, folders }))
const productFolders = (products: Product[]) => products.map(({ id, folders, legacy }) => ({
  id, current: folders ?? SPOKEN_FOLDERS, legacy: legacy?.folders ?? [], requireAll: (folders?.length ?? 0) > 1
}))
const catalogListeners = new Set<(update: CatalogUpdate) => void>()
const jobListeners = new Set<(event: JobProgress) => void>()
let products = productsFor(null)
let languages = languagesFor(null)
let includePrereleases = false
let checkedOnStart = false
let refreshing: Promise<Catalog> | undefined

function refreshCatalog(force = false): Promise<Catalog> {
  refreshing ??= (async () => {
    const listing = await invoke<ChannelListing | null>('refresh_channel')
    const nextProducts = productsFor(listing)
    const catalog = await invoke<Catalog>('refresh_catalog', { products: catalogProducts(nextProducts), force })
    products = nextProducts
    languages = languagesFor(listing)
    for (const listener of catalogListeners) listener({ catalog, products, languages })
    return catalog
  })().finally(() => { refreshing = undefined })
  return refreshing
}

function startJob(gameId: string, productId: string, options: InstallOptions & { remove?: boolean }): Promise<string> {
  const progress = new Channel<JobProgress>((event) => {
    for (const listener of jobListeners) listener(event)
  })
  return invoke('start_job', { gameId, productId, options, progress })
}

const manager: ManagerApi = {
  ...sample,
  async snapshot() {
    const snapshot = await sample.snapshot()
    includePrereleases = snapshot.settings.includePrereleases
    const listing = await invoke<ChannelListing | null>('load_channel')
    const initialProducts = productsFor(listing)
    const catalog = await invoke<Catalog>('load_catalog', { products: catalogProducts(initialProducts) })
    products = initialProducts
    languages = languagesFor(listing)
    if (!checkedOnStart && snapshot.settings.checkOnStart) {
      checkedOnStart = true
      setTimeout(() => {
        void refreshCatalog().catch((error: unknown) => console.error('Could not refresh releases', error))
      }, 0)
    }
    return { ...snapshot, catalog, community, products, languages }
  },
  refreshCatalog,
  onCatalogChanged(listener) {
    catalogListeners.add(listener)
    return () => { catalogListeners.delete(listener) }
  },
  refreshCommunity: async () => community,
  statuses: (gameId) => invoke<ProductStatus[]>('product_statuses', { gameId, products: productFolders(products), includePrereleases }),
  async setSettings(patch) {
    const settings = await sample.setSettings(patch)
    includePrereleases = settings.includePrereleases
    return settings
  },
  install: (gameId, productId, options = {}) => startJob(gameId, productId, options),
  uninstall: (gameId, productId) => startJob(gameId, productId, { remove: true }),
  cancel: (jobId) => invoke('cancel_job', { jobId }),
  onJob(listener) {
    jobListeners.add(listener)
    return () => { jobListeners.delete(listener) }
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
