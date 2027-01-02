// The manager's logic without electron: what ipc.ts exposes to the window. Holds the game list,
// the settings and the catalog, and runs jobs.
import fs from 'node:fs'
import path from 'node:path'
import { CHANNELS, type AddGameResult, type ClearDownloadsResult, type InstallOptions } from '../shared/api'
import { AUDIO_OUTSIDE_SPOKEN, VOICE_FILES, isSupportedFlavor, jobEnded, type AudioOutside, type Catalog, type CatalogUpdate, type CommunityCatalog, type GameInstall, type JobProgress, type LineChanges, type Product, type ProductStatus, type ReleaseInfo, type SendResult, type Settings, type SharingChoice, type SharingStatus, type Snapshot } from '../shared/types'
import { supportsGame } from '../shared/clients'
import { installedVoiceProduct, languagesFor, productById, productsFor } from '../shared/products'
import { compareVersions, meetsSpoken } from '../shared/version'
import { buildCatalog, latestFor, loadCatalog, saveCatalog } from './catalog'
import { COMMUNITY_PREFIX, communityProduct, communityRelease, fetchCommunity, isCommunityProductId, loadCommunity, saveCommunity } from './community'
import { PlainError } from './errors'
import { checkDownloadsPath } from './guard'
import { cleanContributorTmp, cleanLeftovers, clearDownloads } from './cleanup'
import { ContributorService, NO_SECRET_BOX, withUserAgent } from './contributor'
import type { SecretBox } from './contributor-store'
import { addGame, notSupportedMessage, removeGame, scanGames } from './games'
import { addOnsLink, allowedFolders, folderKey, isGameRunning, isLinkedCheckout, linkedCheckoutMessage } from './guard'
import { fetchReleases } from './github'
import { t, setMainLanguage } from './i18n'
import { installProduct, recoverInterrupted, uninstallProduct, type FsOps, type JobContext } from './install'
import { JobManager, type JobSpec } from './jobs'
import { isChannelRelease } from '../shared/channel'
import { channelRelease, withChannel } from './packs-catalog'
import { PACKS_BASE_URL } from './packs-key'
import { packIcon } from './pack-icon'
import { estimatePack, lineChanges } from './packs-plan'
import { fetchIndex, fetchManifest, fetchPreview, loadCachedIndex, loadCachedManifest, loadCachedPreview, withPreview, type ChannelIndexV2, type ChannelOptions, type ChannelPack } from './packs-remote'
import { dropPackState, loadPackState } from './packs-state'
import { normalizeProxy } from './proxy'
import { foldersWithAudioInAddOns, outsideRoot } from './outside'
import { moveVoiceFiles, syncPacks } from './packs-sync'
import { loadLedger, resetInstallId, sendPending, type ShareLedger } from './share'
import { getRecord, loadSettings, loadState, log, sanitizeSettings, saveSettings, updateState, type StateFile } from './state'
import { computeStatuses } from './status'

export interface ServiceOptions {
  dataPath: string
  appVersion: string
  /** Sends an event to every window. */
  send: (channel: string, payload: unknown) => void
  fetchImpl?: typeof fetch
  /** Replaces the registry and default-folder search (tests). */
  autoPaths?: string[]
  isRunning?: () => Promise<boolean>
  ops?: Partial<FsOps>
  backoffMs?: number
  apiBase?: string
  /** Replaces the community registry url (tests). */
  communityUrl?: string
  /** Replaces the voice pack channel's address (tests). */
  packsBaseUrl?: string
  /** Replaces the channel's public key (tests). */
  packsPublicKey?: string
  /** How long a channel request may take before it is given up (default 30 s; tests). */
  packsTimeoutMs?: number
  /** Replaces the site's contributions address (tests, and SPOKEN_SHARE_URL in a dev build). */
  shareUrl?: string
  /** Replaces the site's address (tests, and SPOKEN_SITE_URL in a dev build). */
  siteUrl?: string
  /** Seals the contributor's tokens and cookie; without one, none can be saved. */
  secretBox?: SecretBox
  /** The fetch for the site and the stores, when it must differ from `fetchImpl`. */
  contributorFetch?: typeof fetch
  /** Network work outside `jobs` that a proxy change would cut off: the manager's own update. */
  busyElsewhere?: () => boolean
  settingsChanged?: (settings: Settings, previous: Settings) => void
}

/** A catalog fetched less than this long ago is not fetched again unless forced. */
const FRESH_MS = 5 * 60 * 1000

export const UPDATE_CHECK_MS = 30 * 60 * 1000

/** How often the collected-lines files are looked at while sharing is on. */
export const SHARE_POLL_MS = 5 * 60 * 1000
/** The waits after the 1st, 2nd, 3rd and later failed sends in a row. */
export const SHARE_BACKOFF_MS = [1, 5, 15, 60].map((m) => m * 60 * 1000)

function findsAudioOutside(spoken: string | null | undefined): boolean {
  return !!spoken && (compareVersions(spoken, AUDIO_OUTSIDE_SPOKEN) ?? -1) >= 0
}

export class ManagerService {
  games: GameInstall[] = []
  settings: Settings
  catalog: Catalog
  readonly jobs: JobManager
  readonly contributor: ContributorService
  private refreshing: Promise<Catalog> | null = null
  /** `AddOns folder:productId` of automatic updates cancelled or failed this session; skipped until a check by hand. */
  private autoSkip = new Set<string>()
  private refreshingChannel: Promise<void> | null = null
  /** When the server last gave a verified index; 0 until then. */
  private channelFetchedAt = 0
  private refreshingCommunity: Promise<CommunityCatalog> | null = null
  community: CommunityCatalog
  /** What the channel offers here: `stable`, with the preview's newer packs over it on the Preview channel. */
  channel: ChannelIndexV2 | null = null
  /** The released packs' index: the last verified one, until a refresh brings a newer one. */
  stable: ChannelIndexV2 | null = null
  private preview: ChannelIndexV2 | null = null
  /** What `channel` was made from, so it stays the same object while they do. */
  private joined: { stable: ChannelIndexV2 | null; preview: ChannelIndexV2 | null } = { stable: null, preview: null }
  /** Settles when the first scan is done; handlers wait for it. Never rejects. */
  ready: Promise<void> = Promise.resolve()
  sharingStatus: SharingStatus
  private sharing: { abort: AbortController; done: Promise<SendResult | null> } | null = null
  private shareFailures = 0
  private shareRetryAt = 0
  private shareTimer: ReturnType<typeof setInterval> | null = null
  private updateTimer: ReturnType<typeof setInterval> | null = null
  /** By job id, for a window opened while they run. */
  private jobsNow = new Map<string, JobProgress>()
  /** By game id: a move resumed at the start can end before the window is there to hear of it. */
  private movesEnded = new Map<string, JobProgress>()
  private moves = new Map<string, { on: boolean; jobId: string }>()
  private quitting = false
  /** share.json, read once and kept: every poll would otherwise parse up to LEDGER_CAP hashes. */
  private ledger: ShareLedger

  constructor(private opts: ServiceOptions) {
    this.settings = loadSettings(opts.dataPath)
    setMainLanguage(this.settings.uiLanguage)
    this.catalog = loadCatalog(opts.dataPath)
    this.community = loadCommunity(opts.dataPath)
    this.stable = loadCachedIndex(opts.dataPath, opts.packsPublicKey)
    this.preview = loadCachedPreview(opts.dataPath, opts.packsPublicKey)
    this.joinChannel()
    this.jobs = new JobManager((p) => this.jobProgress(p))
    this.contributor = new ContributorService({
      dataPath: opts.dataPath,
      box: opts.secretBox ?? NO_SECRET_BOX,
      fetchImpl: withUserAgent(opts.contributorFetch ?? opts.fetchImpl ?? fetch, opts.appVersion),
      ...(opts.siteUrl ? { siteUrl: opts.siteUrl } : {}),
      jobs: this.jobs,
      game: (gameId) => this.requireGame(gameId),
      // Released packs alone: a contributor must not send a preview to CurseForge.
      channel: () => this.stable,
      refreshChannel: (options) => this.refreshChannel(options),
      changed: (view) => opts.send(CHANNELS.contributorChanged, view)
    })
    this.ledger = loadLedger(opts.dataPath)
    this.sharingStatus = { sending: false, ...(this.ledger.lastSent ? { lastSent: this.ledger.lastSent } : {}) }
  }

  get dataPath(): string {
    return this.opts.dataPath
  }

  downloadsPath(): string {
    return this.settings.downloadsPath || path.join(this.opts.dataPath, 'downloads')
  }

  /** Starts the first scan; `ready` settles when it ends. */
  init(): Promise<void> {
    this.ready = this.scan()
      .then(async () => {
        // A swap cut short by a crash is undone first, then every leftover is cleared.
        for (const game of this.games) {
          const failed = await recoverInterrupted(game)
          if (failed.length > 0) log(`Could not restore ${failed.join(', ')} on ${game.label}; the backup is kept.`)
        }
        await cleanLeftovers(this.games, this.downloadsPath())
        await cleanContributorTmp(this.opts.dataPath)
        await this.resumeMoves()
      })
      .then(
        () => undefined,
        (err) => log('First scan failed:', err)
      )
    return this.ready
  }

  snapshot(): Snapshot {
    return {
      games: this.games,
      settings: this.settings,
      catalog: this.effectiveCatalog(),
      community: this.community,
      products: this.products(),
      languages: languagesFor(this.channel),
      appVersion: this.opts.appVersion,
      dataPath: this.opts.dataPath,
      platform: process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win32' : 'linux',
      sharingStatus: this.sharingStatus,
      jobs: [...this.jobsNow.values(), ...this.movesEnded.values()]
    }
  }

  private jobProgress(p: JobProgress): void {
    const ended = jobEnded(p)
    if (ended) this.jobsNow.delete(p.jobId)
    else this.jobsNow.set(p.jobId, p)
    if (p.productId === VOICE_FILES) {
      if (ended && p.phase !== 'cancelled') this.movesEnded.set(p.gameId, p)
      else this.movesEnded.delete(p.gameId)
    }
    this.opts.send(CHANNELS.jobProgress, p)
  }

  // ---------------------------------------------------------------- games

  async scan(): Promise<GameInstall[]> {
    this.games = await scanGames(this.opts.dataPath, this.opts.autoPaths ? { autoPaths: this.opts.autoPaths } : {})
    // The game last looked at may be gone, or may be one an earlier run listed that no longer is.
    if (this.settings.lastGameId && !this.games.some((g) => g.id === this.settings.lastGameId)) this.setSettings({ lastGameId: '' })
    this.opts.send(CHANNELS.gamesChanged, this.games)
    return this.games
  }

  requireGame(gameId: string): GameInstall {
    const g = this.games.find((x) => x.id === gameId)
    if (!g) throw new Error('Unknown game')
    return g
  }

  async addGame(input: string): Promise<AddGameResult> {
    const res = await addGame(this.opts.dataPath, input)
    if (res.error || res.games.length === 0) return { error: res.error ?? 'That folder could not be added.' }
    await this.scan()
    const first = res.games[0]!
    // The folder may be listed already under another path, and so another id.
    const folder = folderKey(first.root)
    return { game: this.games.find((g) => folderKey(g.root) === folder) ?? first }
  }

  removeGame(gameId: string): GameInstall[] {
    const g = this.requireGame(gameId)
    removeGame(this.opts.dataPath, g)
    this.games = this.games.filter((x) => x.id !== gameId)
    for (const id of this.jobs.installsOf(gameId)) this.cancel(id)
    if (this.settings.lastGameId === gameId) this.setSettings({ lastGameId: '' })
    this.opts.send(CHANNELS.gamesChanged, this.games)
    return this.games
  }

  // ---------------------------------------------------------------- catalog

  startPeriodicRefresh(): void {
    if (this.updateTimer) return
    this.updateTimer = setInterval(() => void this.backgroundCheck(), UPDATE_CHECK_MS)
    this.updateTimer.unref?.()
    void this.backgroundCheck()
  }

  /** Unlike a manual check, keeps skipping automatic updates the player cancelled or that failed. */
  async backgroundCheck(): Promise<void> {
    await this.ready
    const { checkOnStart, autoUpdateContent } = this.settings
    if (!checkOnStart && !autoUpdateContent) return
    const [catalog, community] = await Promise.allSettled([
      this.refreshCatalog(false),
      checkOnStart ? this.refreshCommunity(false) : null
    ])
    if (catalog.status === 'rejected') log('Catalog refresh failed:', catalog.reason)
    if (community.status === 'rejected') log('Community refresh failed:', community.reason)
    if (catalog.status === 'fulfilled') await this.autoUpdate()
  }

  refreshCatalog(force = false): Promise<Catalog> {
    if (this.refreshing) return this.refreshing
    if (!force && this.catalog.fetchedAt && !this.catalog.offline) {
      const age = Date.now() - Date.parse(this.catalog.fetchedAt)
      if (age >= 0 && age < FRESH_MS) return Promise.resolve(this.effectiveCatalog())
    }
    this.refreshing = this.doRefresh().finally(() => {
      this.refreshing = null
    })
    if (!force) return this.refreshing
    this.autoSkip.clear()
    return this.refreshing.then(async (catalog) => {
      await this.autoUpdate()
      return catalog
    })
  }

  private async doRefresh(): Promise<Catalog> {
    const [res, ch] = await Promise.all([
      fetchReleases({
        dataPath: this.opts.dataPath,
        appVersion: this.opts.appVersion,
        ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
        ...(this.opts.apiBase ? { apiBase: this.opts.apiBase } : {})
      }),
      this.fetchIndexes()
    ])
    this.takeChannel(ch.index, ch.preview)
    if (!ch.offline) this.channelFetchedAt = Date.now()
    // When the request failed and nothing was cached, keep what the catalog already held.
    const keepOld = res.offline && res.releases.length === 0
    const next = keepOld
      ? { ...this.catalog, offline: true, ...(res.error ? { error: res.error } : {}) }
      : buildCatalog(res.releases, {
          fetchedAt: res.fetchedAt,
          offline: res.offline,
          ...(res.error ? { error: res.error } : {})
        })
    this.catalog = next
    try {
      saveCatalog(this.opts.dataPath, next)
    } catch (err) {
      log('Could not save the catalog:', err)
    }
    // The file keeps GitHub's list alone; the window is offered what can be installed, channel packs too.
    const offered = this.effectiveCatalog()
    this.catalogChanged(offered)
    await this.warmManifests()
    return offered
  }

  async autoUpdate(): Promise<void> {
    if (!this.settings.autoUpdateContent) return
    try {
      const state = loadState(this.opts.dataPath)
      const catalog = this.effectiveCatalog()
      const products = this.productLists(state).all
      const games = this.games.filter((g) => isSupportedFlavor(g.flavor)).map((game) => ({ game, folder: folderKey(game.addOnsPath) }))
      // Games can share one AddOns folder: it is updated once, and a version picked on one of them holds for all.
      const queued = new Set<string>()
      for (const { game, folder } of games) {
        const sharing = games.filter((g) => g.folder === folder)
        for (const status of await computeStatuses(game, catalog, this.settings, state, products)) {
          const key = `${folder}:${status.productId}`
          if (status.state !== 'update-available' || status.blockedReason || isCommunityProductId(status.productId)) continue
          if (sharing.some((g) => getRecord(state, g.game.id, status.productId)?.pinned)) continue
          // Retail forks of Spoken carry its folder and an older version number: updating one would wipe it out.
          if (game.flavor === 'retail' && status.productId === 'spoken' && !getRecord(state, game.id, 'spoken')) continue
          if (this.autoSkip.has(key) || queued.has(key)) continue
          // An older version the player is installing is pinned only once that job ends.
          if (this.jobs.busy(folder, status.productId)) continue
          queued.add(key)
          this.install(game.id, status.productId, undefined, (phase) => {
            if (phase !== 'done') this.autoSkip.add(key)
          })
        }
      }
    } catch (err) {
      log('Automatic content update check failed:', err)
    }
  }

  /**
   * Warms the manifest cache of installed channel packs so the Update label can be computed offline. The window has
   * the catalog already; it is told again once a manifest it lacked has arrived, so the label's size can show. What it
   * is told then is the catalog of that moment: a refresh meanwhile may have brought a newer channel.
   */
  private async warmManifests(): Promise<void> {
    const wanted = new Map<string, ChannelPack>()
    const products = this.products()
    for (const game of this.games) {
      for (const p of products) {
        const packs = this.channelPacks(p)
        if (!packs || !p.folders!.some((f) => loadPackState(game, f))) continue
        p.folders!.forEach((f, i) => {
          if (!loadCachedManifest(this.opts.dataPath, f, packs[i]!, this.opts.packsPublicKey)) wanted.set(f, packs[i]!)
        })
      }
    }
    if (wanted.size > 0) {
      const opts = this.channelOptions()
      const got = await Promise.all(
        [...wanted].map(([f, pack]) =>
          fetchManifest(this.opts.dataPath, f, pack, opts).then(
            () => true,
            (err: unknown) => {
              log(`Manifest of ${f}:`, err)
              return false
            }
          )
        )
      )
      if (got.some(Boolean)) this.catalogChanged(this.effectiveCatalog())
    }
  }

  /**
   * Fetches the channel's index alone, without GitHub's list. With `maxAgeMs`, an index that recent will do, and callers
   * at once share one request. Without it a new request is always made, which `signal` can cancel. Rejects when the
   * server gave no verified index, and the last verified one stays.
   */
  refreshChannel(options: { maxAgeMs?: number; signal?: AbortSignal } = {}): Promise<void> {
    if (options.maxAgeMs === undefined) return this.fetchChannel(options.signal)
    if (this.refreshingChannel) return this.refreshingChannel
    if (Date.now() - this.channelFetchedAt < options.maxAgeMs) return Promise.resolve()
    this.refreshingChannel = this.fetchChannel().finally(() => {
      this.refreshingChannel = null
    })
    return this.refreshingChannel
  }

  private async fetchIndexes(signal?: AbortSignal): Promise<Awaited<ReturnType<typeof fetchIndex>> & { preview: ChannelIndexV2 | null | undefined }> {
    const opts = this.channelOptions(signal)
    const [released, preview] = await Promise.all([
      fetchIndex(this.opts.dataPath, opts, () => this.stable),
      this.settings.includePrereleases ? fetchPreview(this.opts.dataPath, opts, () => this.preview) : undefined
    ])
    return { ...released, preview }
  }

  private async fetchChannel(signal?: AbortSignal): Promise<void> {
    const ch = await this.fetchIndexes(signal)
    if (ch.offline || !ch.index) throw new PlainError(t('service.channelUnreadable'))
    // A fetch that changed nothing gives back the index in use. index.json read as v2 can change with the same generatedAt.
    const changed = this.takeChannel(ch.index, ch.preview)
    this.channelFetchedAt = Date.now()
    if (!changed) return
    // A row saying "update first" needs the update it points at to be on offer.
    this.catalogChanged(this.effectiveCatalog())
    void this.warmManifests().catch((err) => log('Manifests of the channel:', err))
  }

  /**
   * Puts fetched indexes in use, each unless the one in use is newer: the catalog's refresh and the channel's can
   * overlap, and the one that started first may finish last. Whether what the channel offers changed.
   * An undefined `preview` was not asked for, so it says nothing of one fetched since; null is a channel without one.
   */
  private takeChannel(index: ChannelIndexV2 | null, preview: ChannelIndexV2 | null | undefined): boolean {
    const older = (a: ChannelIndexV2, b: ChannelIndexV2 | null): boolean => !!b && Date.parse(a.generatedAt) < Date.parse(b.generatedAt)
    if (index && !older(index, this.stable)) this.stable = index
    if (preview !== undefined && !(preview && older(preview, this.preview))) this.preview = preview
    return this.joinChannel()
  }

  /** Offers the picked channel's packs at once, from what was last fetched, then asks the server for the preview's. */
  private channelPicked(): void {
    if (this.joinChannel()) this.catalogChanged(this.effectiveCatalog())
    if (this.settings.includePrereleases) void this.fetchChannel().catch((err) => log('Preview channel:', err))
  }

  /** Makes `channel` from the indexes and the setting; whether it changed. */
  private joinChannel(): boolean {
    const { stable } = this
    const preview = this.settings.includePrereleases ? this.preview : null
    if (stable === this.joined.stable && preview === this.joined.preview) return false
    this.joined = { stable, preview }
    const before = this.channel
    this.channel = stable && withPreview(stable, preview)
    return this.channel !== before
  }

  // ---------------------------------------------------------------- community

  refreshCommunity(force = false): Promise<CommunityCatalog> {
    if (this.refreshingCommunity) return this.refreshingCommunity
    if (!force && this.community.fetchedAt && !this.community.offline) {
      const age = Date.now() - Date.parse(this.community.fetchedAt)
      if (age >= 0 && age < FRESH_MS) return Promise.resolve(this.community)
    }
    this.refreshingCommunity = this.doRefreshCommunity().finally(() => {
      this.refreshingCommunity = null
    })
    return this.refreshingCommunity
  }

  private async doRefreshCommunity(): Promise<CommunityCatalog> {
    const next = await fetchCommunity({
      dataPath: this.opts.dataPath,
      appVersion: this.opts.appVersion,
      ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
      ...(this.opts.communityUrl ? { url: this.opts.communityUrl } : {})
    })
    this.community = next
    try {
      saveCommunity(this.opts.dataPath, next)
    } catch (err) {
      log('Could not save the community list:', err)
    }
    this.opts.send(CHANNELS.communityChanged, next)
    return next
  }

  // Keyed by the index and registry objects, which a fetch keeps when nothing changed, and by the delisted ids.
  private productsMemo: { channel: ChannelIndexV2 | null; community: CommunityCatalog; listed: Product[]; listedIds: Set<string>; delisted: string; all: Product[]; products: Product[] } | null = null

  /**
   * Every product, then the window's share of them: Spoken and the voice packs. The table, every team's and new
   * language's pack the channel lists, the registry's packs, and those installed earlier, in any game, that no list
   * carries any more, so they can still be seen and removed.
   */
  private productLists(state: StateFile = loadState(this.opts.dataPath)): { all: Product[]; products: Product[] } {
    let memo = this.productsMemo
    if (memo?.channel !== this.channel || memo.community !== this.community) {
      const listed = [...productsFor(this.channel), ...this.community.packs.map((p) => communityProduct(p))]
      const listedIds = new Set(listed.map((p) => p.id))
      memo = { channel: this.channel, community: this.community, listed, listedIds, delisted: '', all: listed, products: listed.filter((p) => p.kind !== 'community') }
    }
    const { listedIds } = memo
    const installed = Object.values(state.installs).flatMap((perGame) => Object.keys(perGame))
    const delistedIds = [...new Set(installed.filter((id) => !listedIds.has(id)))].sort()
    if (delistedIds.join('\n') !== memo.delisted) {
      const all = [...memo.listed, ...delistedIds.flatMap((id) => this.delistedProduct(id) ?? [])]
      memo = { ...memo, delisted: delistedIds.join('\n'), all, products: all.filter((p) => p.kind !== 'community') }
    }
    this.productsMemo = memo
    return memo
  }

  /** Spoken and the voice packs, delisted ones among them: what the window is sent. */
  products(): Product[] {
    return this.productLists().products
  }

  /** The products follow the channel, so the window is sent them with every catalog. */
  private catalogChanged(catalog: Catalog): void {
    this.opts.send(CHANNELS.catalogChanged, { catalog, products: this.products(), languages: languagesFor(this.channel) } satisfies CatalogUpdate)
  }

  /** The products plus the registry's packs, delisted ones among them. */
  private allProducts(): Product[] {
    return this.productLists().all
  }

  /** The catalog with the registry's packs as one release each. */
  private effectiveCatalog(): Catalog {
    const releases = { ...this.catalog.releases }
    for (const p of this.community.packs) releases[COMMUNITY_PREFIX + p.id] = [communityRelease(p)]
    return withChannel({ ...this.catalog, releases }, this.products(), this.channel, this.packsBase())
  }

  private packsBase(): string {
    return this.opts.packsBaseUrl ?? PACKS_BASE_URL
  }

  private channelOptions(signal?: AbortSignal): ChannelOptions {
    return {
      baseUrl: this.packsBase(),
      userAgent: `SpokenManager/${this.opts.appVersion}`,
      ...(this.opts.packsPublicKey ? { publicKey: this.opts.packsPublicKey } : {}),
      ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
      signal: signal ?? AbortSignal.timeout(this.opts.packsTimeoutMs ?? 30000)
    }
  }

  /** The channel's pack for each folder of a voice product, in folder order; null unless the channel carries every one. */
  private channelPacks(product: Product): ChannelPack[] | null {
    if (product.kind !== 'voices' || !this.channel || !product.folders || product.folders.length === 0) return null
    const packs = product.folders.map((f) => this.channel!.packs[f])
    return packs.every((p) => !!p) ? (packs as ChannelPack[]) : null
  }

  /** The highest `requires.Spoken` among a product's channel folders, as `3.1.0`. */
  private requiredSpoken(product: Product): string | null {
    const versions = (this.channelPacks(product) ?? []).map((p) => p.requires.Spoken.slice(2))
    return versions.sort((a, b) => compareVersions(a, b) ?? 0).at(-1) ?? null
  }

  /**
   * What an update of a channel product would download and which voiced lines it changes, judged from the cached
   * manifests; null when one is missing. No lines when a folder has no state: one installed by another client would
   * count every line as new.
   */
  private deltaOf(game: GameInstall, product: Product, packs: ChannelPack[]): { files: number; bytes: number; lines: LineChanges | null } | null {
    const folders = product.folders!.map((f, i) => ({ manifest: loadCachedManifest(this.opts.dataPath, f, packs[i]!, this.opts.packsPublicKey), state: loadPackState(game, f) }))
    let files = 0
    let bytes = 0
    const lines = { added: 0, updated: 0, removed: 0 }
    for (const { manifest, state } of folders) {
      if (!manifest) return null
      const d = estimatePack(manifest, state)
      files += d.files
      bytes += d.bytes
      if (!state) continue
      const l = lineChanges(manifest, state)
      lines.added += l.added
      lines.updated += l.updated
      lines.removed += l.removed
    }
    const changed = folders.every((f) => f.state) && lines.added + lines.updated + lines.removed > 0
    return { files, bytes, lines: changed ? lines : null }
  }

  private async installedSpoken(game: GameInstall): Promise<string | undefined> {
    return (await computeStatuses(game, this.effectiveCatalog(), this.settings, loadState(this.opts.dataPath), [productById('spoken')!]))[0]?.installedVersion
  }

  /**
   * Whether Spoken `version` will do for a pack that needs `need`. The Preview channel lists a pack
   * before the Spoken it needs is out, so a beta of that Spoken does until the release is offered.
   */
  private spokenMeets(version: string | undefined, need: string): boolean {
    return meetsSpoken(version, need, !meetsSpoken(this.pickRelease('spoken')?.version, need))
  }

  /** Installs the newest Spoken release when the installed one is older than the pack needs; refuses when none is new enough. */
  private async ensureSpoken(game: GameInstall, product: Product, ctx: JobContext, outside: boolean): Promise<void> {
    const packs = this.requiredSpoken(product)
    const need = outside && !findsAudioOutside(packs) ? AUDIO_OUTSIDE_SPOKEN : packs
    if (!need) return
    const spoken = await this.installedSpoken(game)
    const meets = (version: string | undefined) => (need === packs ? this.spokenMeets(version, need) : meetsSpoken(version, need))
    if (meets(spoken)) return
    const release = this.pickRelease('spoken')
    if (!release || !meets(release.version)) {
      throw new PlainError(t('service.needsSpoken', { product: product.title, need }))
    }
    // Spoken's own 'done' would end the pack's job, so it is reported as a step of the pack's job.
    const inner: JobContext = {
      ...ctx,
      emit: (p) => ctx.emit({ ...p, productId: product.id, phase: p.phase === 'done' ? 'installing' : p.phase, ...(p.phase === 'done' ? { message: t('service.upToDate') } : {}) })
    }
    await installProduct(game, productById('spoken')!, release, inner)
    this.releasePins(game, 'spoken')
  }

  private async syncChannel(game: GameInstall, product: Product, ctx: JobContext, repair: boolean): Promise<void> {
    const packs = this.channelPacks(product)
    if (!packs) throw new PlainError(t('service.notOnServer', { product: product.title }))
    const opts = this.channelOptions(ctx.signal)
    const manifests = await Promise.all(packs.map((p, i) => fetchManifest(this.opts.dataPath, product.folders![i]!, p, opts)))
    const outside = this.keepsAudioOutside(game)
    await this.ensureSpoken(game, product, ctx, outside)
    await syncPacks(game, { product, manifests, baseUrl: this.packsBase(), repair, outside }, ctx)
  }

  private findProduct(productId: string): Product | undefined {
    return this.allProducts().find((p) => p.id === productId)
  }

  /** A pack installed earlier that its list no longer carries, rebuilt from its id. */
  private delistedProduct(productId: string): Product | null {
    if (isCommunityProductId(productId)) return communityProduct({ id: productId.slice(COMMUNITY_PREFIX.length) })
    return installedVoiceProduct(productId)
  }

  // ---------------------------------------------------------------- statuses

  async statuses(gameId: string): Promise<ProductStatus[]> {
    const game = this.requireGame(gameId)
    const state = loadState(this.opts.dataPath)
    const products = this.productLists(state).all
    const out = await computeStatuses(game, this.effectiveCatalog(), this.settings, state, products)
    const spoken = out.find((s) => s.productId === 'spoken')?.installedVersion
    for (const status of out) {
      if (!isChannelRelease(status.latest)) continue
      const product = products.find((p) => p.id === status.productId)!
      const need = this.requiredSpoken(product)
      if (need && !this.spokenMeets(spoken, need)) status.needsSpoken = need
      if (status.state !== 'update-available') continue
      const packs = this.channelPacks(product)
      const delta = packs && this.deltaOf(game, product, packs)
      if (!delta) continue
      if (delta.files > 0) status.delta = { files: delta.files, bytes: delta.bytes }
      if (delta.lines) status.lines = delta.lines
    }
    return out
  }

  // ---------------------------------------------------------------- jobs

  private pickRelease(productId: string, version?: string): ReleaseInfo | undefined {
    const catalog = this.effectiveCatalog()
    if (version) return (catalog.releases[productId] ?? []).find((r) => r.version === version)
    return latestFor(catalog, productId, this.settings.includePrereleases || productId.startsWith(COMMUNITY_PREFIX))
  }

  private jobContext(jobId: string, signal: AbortSignal, emit: (p: JobProgress) => void) {
    return {
      jobId,
      dataPath: this.opts.dataPath,
      downloadsPath: this.downloadsPath(),
      keepDownloads: this.settings.keepDownloads,
      signal,
      emit,
      userAgent: `SpokenManager/${this.opts.appVersion}`,
      ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
      ...(this.opts.ops ? { ops: this.opts.ops } : {}),
      ...(this.opts.isRunning ? { isRunning: this.opts.isRunning } : {}),
      ...(this.opts.backoffMs !== undefined ? { backoffMs: this.opts.backoffMs } : {})
    }
  }

  /** The release of the version that is installed, for a repair. */
  private async releaseToRepair(gameId: string, product: Product): Promise<ReleaseInfo> {
    const status = (await this.statuses(gameId)).find((s) => s.productId === product.id)
    if (!status || status.installedFolders.length === 0) throw new PlainError(t('service.nothingToRepair', { product: product.title }))
    const version = status.installedVersion
    const release = version ? this.pickRelease(product.id, version) : undefined
    if (!release) {
      throw new PlainError(
        version
          ? t('service.versionGoneRepair', { version, product: product.title })
          : t('service.versionUnknownRepair', { product: product.title })
      )
    }
    return release
  }

  install(gameId: string, productId: string, options?: InstallOptions, onEnded?: JobSpec['onEnded']): string {
    const game = this.requireGame(gameId)
    const product = this.findProduct(productId)
    if (!product) throw new Error('Unknown product')
    const wrongGame = supportsGame(product, game.flavor) ? null : t('games.packNotForGame', { product: product.title, game: game.label })
    const refused = isSupportedFlavor(game.flavor) ? wrongGame : notSupportedMessage(game.flavorFolder)
    const repair = options?.repair === true
    const wanted = repair ? undefined : options?.version
    const release = repair ? undefined : this.pickRelease(productId, wanted)
    const channel = channelRelease(product, this.channel, this.packsBase())
    const pinned = !!wanted && !!release && release.version !== this.pickRelease(productId)?.version
    return this.jobs.enqueue({
      gameId,
      lane: folderKey(game.addOnsPath),
      productId,
      ...(onEnded ? { onEnded } : {}),
      action: repair ? 'repair' : 'install',
      ...(release ? { version: release.version } : {}),
      run: async (ctx) => {
        if (refused) throw new PlainError(refused)
        const context = this.jobContext(ctx.jobId, ctx.signal, ctx.emit)
        if (channel && !wanted) {
          await this.syncChannel(game, product, context, repair)
        } else if (repair) {
          const again = await this.releaseToRepair(game.id, product)
          this.dropChannelState(game, product)
          await installProduct(game, product, again, { ...context, repair: true })
        } else {
          if (!release) {
            throw new PlainError(
              wanted
                ? t('service.versionNotListed', { version: wanted, product: product.title })
                : this.catalog.fetchedAt
                  ? t('service.noReleaseYet', { product: product.title })
                  : t('service.listNotLoaded')
            )
          }
          if (product.id === 'spoken' && this.keepsAudioOutside(game) && !findsAudioOutside(release.version)) {
            throw new PlainError(t('service.outsideNeedsSpoken', { need: AUDIO_OUTSIDE_SPOKEN }))
          }
          this.dropChannelState(game, product)
          await installProduct(game, product, release, { ...context, pinned })
        }
        this.releasePins(game, product.id)
      }
    })
  }

  /**
   * Call after a job on `game` succeeds: a pin left on another game sharing the folder, for a version the job
   * replaced, would stop the folder's automatic updates for good.
   */
  private releasePins(game: GameInstall, productId: string): void {
    const folder = folderKey(game.addOnsPath)
    const others = this.games.filter((g) => g.id !== game.id && folderKey(g.addOnsPath) === folder)
    if (others.length === 0) return
    updateState(this.opts.dataPath, (state) => {
      const version = getRecord(state, game.id, productId)?.version
      for (const other of others) {
        const record = getRecord(state, other.id, productId)
        if (record?.pinned && record.version !== version) delete record.pinned
      }
    })
  }

  /**
   * Before a zip from GitHub replaces a voice product's folders: the channel revs recorded for them would
   * no longer describe what is installed. Dropped first rather than after, so no status can see them in
   * between; if the install fails, the folders are only hashed again on the next channel sync.
   */
  private dropChannelState(game: GameInstall, product: Product): void {
    if (product.kind === 'voices') for (const f of product.folders ?? []) dropPackState(game, f)
  }

  uninstall(gameId: string, productId: string): string {
    const game = this.requireGame(gameId)
    const target = this.findProduct(productId)
    if (!target) throw new Error('Unknown product')
    const refused = isSupportedFlavor(game.flavor) ? null : notSupportedMessage(game.flavorFolder)
    return this.jobs.enqueue({
      gameId,
      lane: folderKey(game.addOnsPath),
      productId,
      action: 'uninstall',
      run: async (ctx) => {
        if (refused) throw new PlainError(refused)
        const result = await uninstallProduct(game, target, this.jobContext(ctx.jobId, ctx.signal, ctx.emit))
        this.releasePins(game, productId)
        if (target.kind === 'voices') for (const f of result.removed) dropPackState(game, f)
      }
    })
  }

  // ---------------------------------------------------------------- voice files outside AddOns

  private keepsAudioOutside(game: GameInstall): boolean {
    return loadState(this.opts.dataPath).audioOutside.includes(game.id)
  }

  async audioOutside(gameId: string): Promise<AudioOutside> {
    const game = this.requireGame(gameId)
    const on = this.keepsAudioOutside(game)
    const link = await addOnsLink(game.addOnsPath)
    return {
      on,
      wanted: this.moves.get(gameId)?.on ?? null,
      blocked: on ? null : await this.outsideBlocked(game),
      linked: link && path.basename(link),
      left: on ? await foldersWithAudioInAddOns(game, this.voiceFolders()) : []
    }
  }

  private voiceFolders(): string[] {
    const voices = this.productLists().all.filter((p) => p.kind === 'voices')
    return [...new Set(voices.flatMap(allowedFolders))]
  }

  /** In plain words; null when nothing stops it. */
  private async outsideBlocked(game: GameInstall): Promise<string | null> {
    if (!isSupportedFlavor(game.flavor)) return notSupportedMessage(game.flavorFolder)
    if (await isLinkedCheckout(game.addOnsPath)) return linkedCheckoutMessage()
    // Another game reading the same AddOns folder would look for the clips in its own Sound folder, and play none.
    const folder = folderKey(game.addOnsPath)
    const other = this.games.find((g) => g.id !== game.id && folderKey(g.addOnsPath) === folder)
    if (other) return t('service.outsideShared', { game: other.label })
    if (!game.writable) return t('install.notWritable', { path: game.addOnsPath })
    const spoken = await this.installedSpoken(game)
    if (!spoken) return t('service.outsideNoSpoken', { need: AUDIO_OUTSIDE_SPOKEN })
    return findsAudioOutside(spoken) ? null : t('service.outsideOldSpoken', { need: AUDIO_OUTSIDE_SPOKEN, have: spoken })
  }

  async gameRunning(gameId: string): Promise<boolean> {
    return this.isRunning(this.requireGame(gameId))
  }

  private isRunning(game: GameInstall): Promise<boolean> {
    return (this.opts.isRunning ?? (() => isGameRunning(game.flavor)))()
  }

  /** The same request while its move waits or runs gives that move's job; the opposite one takes its place. */
  async setAudioOutside(gameId: string, on: boolean): Promise<string> {
    const game = this.requireGame(gameId)
    const current = this.moves.get(gameId)
    if (current?.on === on) return current.jobId
    if (current) this.cancel(current.jobId)
    return this.startMove(game, on, false)
  }

  /** Channel packs alone move: a zip's pack is put into AddOns by every version of it. */
  private startMove(game: GameInstall, on: boolean, resumed: boolean): string {
    updateState(this.opts.dataPath, (s) => {
      s.audioOutsideWanted[game.id] = on
    })
    const jobId = this.jobs.enqueue({
      gameId: game.id,
      lane: folderKey(game.addOnsPath),
      productId: VOICE_FILES,
      action: 'move',
      onEnded: (phase) => {
        // Kept for the next start: it was the quit that stopped this move, not the player.
        if (this.quitting && phase !== 'done') return
        this.forgetMove(game.id, move)
      },
      run: async (ctx) => {
        const blocked = on ? await this.outsideBlocked(game) : null
        if (blocked) throw new PlainError(blocked)
        const folders = this.voiceFolders().filter((f) => fs.existsSync(path.join(game.addOnsPath, f)) && (loadPackState(game, f) || fs.existsSync(path.join(outsideRoot(game), f))))
        const moved = await moveVoiceFiles(game, { folders, outside: on }, this.jobContext(ctx.jobId, ctx.signal, ctx.emit))
        updateState(this.opts.dataPath, (s) => {
          s.audioOutside = [...s.audioOutside.filter((g) => g !== game.id), ...(on ? [game.id] : [])]
          if (this.moves.get(game.id) === move) delete s.audioOutsideWanted[game.id]
        })
        // A resumed move that finds nothing to do was cut short after its files had moved.
        const changed = moved || (resumed && folders.length > 0)
        // The game finds files in Sound only when it starts. Asked last: it may have been started or closed meanwhile.
        if (changed && (await this.isRunning(game))) {
          ctx.emit({ jobId: ctx.jobId, gameId: game.id, productId: VOICE_FILES, action: 'move', phase: 'done', received: 0, total: 0, bytesPerSecond: 0, message: t('service.voicesMovedRestart') })
        }
      }
    })
    const move = { on, jobId }
    this.moves.set(game.id, move)
    return jobId
  }

  /** Does nothing once a newer request has taken the move's place. */
  private forgetMove(gameId: string, move: { on: boolean }): void {
    if (this.moves.get(gameId) !== move) return
    this.moves.delete(gameId)
    try {
      updateState(this.opts.dataPath, (s) => {
        delete s.audioOutsideWanted[gameId]
      })
    } catch (err) {
      // Thrown, it would keep the player's cancel from stopping the job.
      log('Could not forget the move of voice files:', err)
    }
  }

  /** A move that is no longer possible is dropped, so it cannot fail at every start. */
  private async resumeMoves(): Promise<void> {
    for (const [gameId, on] of Object.entries(loadState(this.opts.dataPath).audioOutsideWanted)) {
      const game = this.games.find((g) => g.id === gameId)
      const blocked = !game ? 'the game is not listed any more' : on ? await this.outsideBlocked(game) : null
      if (game && !blocked) {
        this.startMove(game, on, true)
        continue
      }
      log(`Not moving the voice files of ${game?.label ?? gameId} after all: ${blocked}`)
      updateState(this.opts.dataPath, (s) => {
        delete s.audioOutsideWanted[gameId]
      })
    }
  }

  donationOf(productId: string): string | null {
    return productsFor(this.channel).find((p) => p.id === productId)?.donation ?? null
  }

  packIcon(sha256: string): Promise<string | null> {
    return packIcon(sha256, this.channelOptions())
  }

  /** Deletes the kept zips; not while a download or install runs. */
  async clearDownloads(): Promise<ClearDownloadsResult> {
    if (this.jobs.active().length > 0) throw new PlainError(t('service.waitForJobs'))
    return clearDownloads(this.downloadsPath())
  }

  cancel(jobId: string): void {
    // Before the job has stopped: a crash while its files go back must not start the move again.
    for (const [gameId, move] of this.moves) if (move.jobId === jobId) this.forgetMove(gameId, move)
    this.jobs.cancel(jobId)
  }

  /** Unlike a cancel, leaves a move of voice files to start again at the next start. */
  quit(): Promise<void> {
    this.quitting = true
    return this.jobs.cancelAll()
  }

  // ---------------------------------------------------------------- sharing

  /** Looks at the files now and every SHARE_POLL_MS; each look sends only when sharing is on. */
  startSharing(): void {
    if (this.shareTimer) return
    this.shareTimer = setInterval(() => void this.shareTick(false), SHARE_POLL_MS)
    this.shareTimer.unref?.()
    void this.ready.then(() => this.shareTick(false))
  }

  /**
   * "Send now": reads every file, whatever the backoff says, after any send already running.
   * Null when Sharing went off meanwhile.
   */
  async sendNow(): Promise<SendResult | null> {
    if (this.settings.sharing !== 'on') throw new PlainError(t('service.turnOnSharing'))
    while (this.sharing) await this.sharing.done
    return this.shareTick(true)
  }

  /** A new random id for this manager; the lines already sent are not sent again. */
  resetShareId(): void {
    resetInstallId(this.opts.dataPath, this.ledger)
  }

  private setSharingStatus(next: SharingStatus): void {
    this.sharingStatus = next
    this.opts.send(CHANNELS.sharingChanged, next)
  }

  /** Off stops a send at once; on sends what is there now rather than at the next poll. */
  private sharingChanged(was: SharingChoice): void {
    const now = this.settings.sharing
    if (was === 'on' && now !== 'on') this.sharing?.abort.abort()
    if (was !== 'on' && now === 'on') {
      this.shareFailures = 0
      this.shareRetryAt = 0
      void this.shareTick(true)
    }
  }

  /** One send, unless one runs, sharing is off, or a failure's wait has not passed. */
  async shareTick(force: boolean): Promise<SendResult | null> {
    if (this.settings.sharing !== 'on' || this.sharing) return null
    if (!force && Date.now() < this.shareRetryAt) return null
    const abort = new AbortController()
    const done = this.share(abort.signal, force).finally(() => {
      this.sharing = null
    })
    this.sharing = { abort, done }
    return done
  }

  private async share(signal: AbortSignal, all: boolean): Promise<SendResult | null> {
    this.setSharingStatus({ ...this.sharingStatus, sending: true })
    let result: SendResult | null = null
    try {
      result = await sendPending({
        dataPath: this.opts.dataPath,
        ledger: this.ledger,
        games: this.games.filter((g) => isSupportedFlavor(g.flavor)),
        appVersion: this.opts.appVersion,
        contributionName: this.settings.contributionName,
        signal,
        all,
        ...(this.opts.fetchImpl ? { fetchImpl: this.opts.fetchImpl } : {}),
        ...(this.opts.shareUrl ? { url: this.opts.shareUrl } : {})
      })
    } catch (err) {
      if (!signal.aborted) log('Sharing failed:', err)
    }
    const { error: _old, ...status } = this.sharingStatus
    const next: SharingStatus = { ...status, sending: false, ...(this.ledger.lastSent ? { lastSent: this.ledger.lastSent } : {}) }
    if (result && (result.outcome === 'sent' || result.outcome === 'nothing')) {
      this.shareFailures = 0
      this.shareRetryAt = 0
      if (result.outcome === 'sent') log(`Sharing: sent ${result.count} line(s).`)
    } else if (result) {
      const wait = SHARE_BACKOFF_MS[Math.min(this.shareFailures, SHARE_BACKOFF_MS.length - 1)]!
      this.shareFailures++
      this.shareRetryAt = Date.now() + wait
      next.error = result.outcome === 'rate-limited' ? 'The site asked to wait. Spoken will try again later.' : result.error
      log(`Sharing: ${result.outcome}${result.outcome === 'failed' ? `: ${result.error}` : ''}; next try in ${Math.round(wait / 60000)} min.`)
    }
    this.setSharingStatus(next)
    return result
  }

  // ---------------------------------------------------------------- settings

  setSettings(patch: Partial<Settings>): Settings {
    const clean: Partial<Settings> = {}
    const merged = sanitizeSettings(patch, this.settings)
    for (const key of Object.keys(patch) as (keyof Settings)[]) {
      if (key in merged) (clean as Record<string, unknown>)[key] = merged[key]
    }
    if (typeof clean.downloadsPath === 'string') {
      const problem = checkDownloadsPath(clean.downloadsPath, this.games)
      if (problem) throw new PlainError(problem)
    }
    if (typeof clean.proxy === 'string') {
      // Saved in the form both stacks read, so the window shows what is actually in use.
      clean.proxy = normalizeProxy(clean.proxy)
      // Changing it drops the connections in flight, so a download, a publish or the manager's own update
      // must finish first.
      if (clean.proxy !== this.settings.proxy && (this.jobs.active().length > 0 || this.opts.busyElsewhere?.())) {
        throw new PlainError(t('service.waitForJobs'))
      }
    }
    const previous = this.settings
    this.settings = { ...this.settings, ...clean }
    setMainLanguage(this.settings.uiLanguage)
    try {
      saveSettings(this.opts.dataPath, this.settings)
    } catch (err) {
      log('Could not save the settings:', err)
    }
    if (previous.includePrereleases !== this.settings.includePrereleases) this.channelPicked()
    this.sharingChanged(previous.sharing)
    if (!previous.autoUpdateContent && this.settings.autoUpdateContent) void this.ready.then(() => this.autoUpdate())
    this.opts.settingsChanged?.(this.settings, previous)
    return this.settings
  }
}
