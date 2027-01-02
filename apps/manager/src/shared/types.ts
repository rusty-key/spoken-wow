// The one file the main process and the window both import: what the app talks about.

/** The game versions Spoken runs on, by their folder: `_forever_` (Forever), `_classic_era_`, `_anniversary_`, `_retail_`. */
export type Flavor = 'forever' | 'classic_era' | 'anniversary' | 'retail'

/** One World of Warcraft install: a flavor folder such as `...\World of Warcraft\_forever_`. */
export interface GameInstall {
  /** Stable id: the first 12 hex digits of sha1(lower-cased `root`). */
  id: string
  /** The flavor folder. */
  root: string
  /** `<root>\Interface\AddOns`; may not exist yet. */
  addOnsPath: string
  /** `_forever_`. */
  flavorFolder: string
  flavor: Flavor
  /** The Blizzard product code from `.build.info` / `.flavor.info`, e.g. `wow_forever`. */
  product: string
  /** What the player calls it: "WoW: Forever", "WoW: Classic Era", "WoW: Anniversary", "WoW: Retail". */
  label: string
  /** `1.60.1.70450`, when `.build.info` says. */
  gameVersion?: string
  /** Found by the scan, or added by hand. */
  source: 'auto' | 'manual'
  /** Whether the AddOns folder (or its parent) can be written to. */
  writable: boolean
}

/**
 * The game versions Spoken runs on, as publishers/spoken/spoken.md says: made and tested on
 * Forever (`_forever_`), and installs on Classic Era, Anniversary and Retail. The scan lists no other. Which voice
 * packs a game gets is a matter of each pack (shared/clients.ts).
 */
export const SUPPORTED_FLAVORS: Flavor[] = ['forever', 'classic_era', 'anniversary', 'retail']

/** `_forever_, _classic_era_, _anniversary_ or _retail_`, for the texts that tell the player which folder to pick. */
export const FLAVOR_FOLDER_LIST = SUPPORTED_FLAVORS.map((f) => `_${f}_`).join(', ').replace(/, ([^,]*)$/, ' or $1')

export function isSupportedFlavor(flavor: Flavor): boolean {
  return SUPPORTED_FLAVORS.includes(flavor)
}

export type Section = 'quests' | 'places' | 'readables' | 'bosses' | 'stories'
export type QuestsPack = 'all' | 'alliance' | 'horde' | 'shared' | 'gossip'
export type QuestsSide = Exclude<QuestsPack, 'all'>

/** Every voice section, in the order the Voice Packs page lists them. */
export const SECTIONS: readonly Section[] = ['quests', 'places', 'readables', 'bosses', 'stories']
/** The quests sides, in the order a quests bundle holds their folders. */
export const QUESTS_SIDES: readonly QuestsSide[] = ['alliance', 'horde', 'shared', 'gossip']

/** A language code as the game and a pack's .toc write it: `deDE`. */
export const LANG_CODE = /^[a-z]{2}[A-Z]{2}$/
/** A team's slug. */
export const TEAM_SLUG = /^[a-z][a-z0-9-]{1,40}$/

/** The team that released a pack, as index-v2.json names it. */
export interface ChannelTeam {
  /** Frozen once the team has released: it is part of its packs' folders. */
  slug: string
  name: string
  /** A non-official team's packs say who made them. */
  official: boolean
}

/** What can be installed: Spoken itself, or a voice pack. A static table (shared/products.ts). */
export interface Product {
  /** `spoken`, `quests-audio`, `quests-audio-alliance`, `places-audio-deDE`, ... (the release tag prefix). */
  id: string
  kind: 'addon' | 'voices' | 'community'
  /** "Spoken","Quests voices", "Places voices", "Readables voices", "Bosses voices". */
  title: string
  /** One line for the card. */
  description: string
  section?: Section
  /** `enUS`, `deDE`, ... for a voice pack. */
  lang?: string
  /** For English quests packs: which of the five. A language's quests pack is `all`. */
  pack?: QuestsPack
  /** The release tag is `<id>/v<version>`. */
  tagPrefix: string
  /** Folders the zip installs, when known in advance (voice packs). Spoken's come from the zip itself. */
  folders: string[] | null
  /** Regular-expression source an asset name must match (the zip). */
  assetPattern: string
  /**
   * What the pack was released as before its section was renamed (Places was zones-audio and
   * SpokenZonesAudio, Readables books-audio and SpokenBooksAudio): its releases still count, its
   * folder is still this product's, and installing the new one moves it to the backup.
   */
  legacy?: { id: string; tagPrefix: string; folders: string[]; assetPattern: string }
  /**
   * Who released a voice pack, as the channel says: null for an official team's pack in the language's plain folders,
   * absent when the channel does not carry it. A team's pack installed before the channel dropped it keeps its slug as
   * its name.
   */
  team?: ChannelTeam | null
  /** The people a voice pack is credited to, as the channel names them, its team's admins first. */
  authors?: readonly string[]
  /** The sha256 of a voice pack's icon on the channel, which the window asks for with `packIcon`. */
  icon?: string
  /** The donation page of the team that released a voice pack, as the channel names it. */
  donation?: string
  /** Read through supportsGame: a missing list does not mean every game. */
  clients?: readonly Flavor[]
}

/**
 * A voice pack's author: its team, or PAGE_AUTHOR, with no name, which the window gives, for a pack the channel lists
 * with no team (an official team's, in the language's plain folders).
 */
export interface PackAuthor {
  /** The team's slug, or PAGE_AUTHOR. */
  key: string
  name: string | null
  official: boolean
}

/** A voice language the Voice Packs page can list, named in its own words. */
export interface VoiceLanguage {
  code: string
  name: string
}

/** What the window is told when the catalog changes: the products and languages follow the channel. */
export interface CatalogUpdate {
  catalog: Catalog
  products: Product[]
  languages: VoiceLanguage[]
}

/**
 * One voice pack made by a player, as spoken.quest lists it. Its author submits each version
 * there and an admin approves it, so somebody has looked at it. Installs as the folder
 * `SpokenCommunity_<id>`.
 */
export interface CommunityPack {
  /** Lower-case letters, digits and hyphens: `elune-quests-deDE`. Unique in the registry. */
  id: string
  title: string
  /** The player or group that made it. */
  author: string
  description: string
  /** `enUS`, `deDE`, ... */
  lang: string
  section: Section
  version: string
  /** Bytes of the zip. */
  size: number
  /** Required. The download is refused when it does not match. */
  sha256: string
  /** An https GitHub release asset (github.com/<owner>/<repo>/releases/download/...). */
  url: string
  /** Where the author talks about it (an https link), if anywhere. */
  homepage?: string
  /** `CC-BY-4.0`, `All rights reserved`, ... as the author states it. */
  license?: string
  /** `2026-10-18`. */
  addedAt: string
  /** Read through supportsGame: a missing list does not mean every game. */
  clients?: readonly Flavor[]
}

/** The folder a community pack installs as. */
export function communityFolder(id: string): string {
  return `SpokenCommunity_${id}`
}

export interface CommunityCatalog {
  fetchedAt: string | null
  /** The last fetch failed and this is what was kept. */
  offline: boolean
  error?: string
  packs: CommunityPack[]
}

/** One GitHub release of a product. */
export interface ReleaseInfo {
  productId: string
  tag: string
  /** `3.5.0`, `3.5.0-alpha.1`. */
  version: string
  prerelease: boolean
  publishedAt: string
  /** The release notes, markdown. */
  notes: string
  assetName: string
  assetSize: number
  assetUrl: string
  /** Where the same zip can be fetched when `assetUrl` fails. */
  fallbackUrl?: string
  /** `sha256:<hex>` from GitHub or the signed channel index, when there is one. */
  digest?: string
  htmlUrl: string
}

export type InstallState =
  /** Nothing of it is installed. */
  | 'not-installed'
  | 'up-to-date'
  | 'update-available'
  /** Installed, newer than anything released (a development build, or a pre-release not offered). */
  | 'ahead'
  /** One of its folders is a junction or symlink, or the AddOns folder is a link into a git checkout. Never touched. */
  | 'linked'
  /** Installed by hand, or by another tool, and no release is known to compare. */
  | 'unknown'

export interface LineChanges {
  added: number
  updated: number
  removed: number
}

/** What is installed for one product on one game, and what could be. */
export interface ProductStatus {
  gameId: string
  productId: string
  state: InstallState
  /** The version in the folder's `.toc`, or the one the manager recorded. */
  installedVersion?: string
  /** The folders found on disk. */
  installedFolders: string[]
  /** The newest release for the player's channel, if the catalog is known. */
  latest?: ReleaseInfo
  /** For a channel pack with an update: what it would download, judged from what was recorded. */
  delta?: { files: number; bytes: number }
  /** For a channel pack with an update: the voiced lines it adds, changes and removes, against what was recorded. */
  lines?: LineChanges
  /** For a channel pack: the Spoken version it needs, when the one installed is older or missing. */
  needsSpoken?: string
  /** Why nothing may be done (`linked`, not writable, ...). */
  blockedReason?: string
}

/**
 * The languages of the manager's own window, not of the voice packs. `Intl` does not know the
 * game's codes (`zhCN`) and would silently use the system language, hence `bcp47`.
 */
export const UI_LANGUAGES = [
  { code: 'enUS', bcp47: 'en-US' },
  { code: 'deDE', bcp47: 'de-DE' },
  // One Spanish window serves both Spanish voice languages, so it is not named after Spain.
  { code: 'esES', bcp47: 'es-ES', name: 'Español' },
  { code: 'frFR', bcp47: 'fr-FR' },
  { code: 'koKR', bcp47: 'ko-KR' },
  { code: 'ptBR', bcp47: 'pt-BR' },
  { code: 'ruRU', bcp47: 'ru-RU' },
  { code: 'zhCN', bcp47: 'zh-CN' },
  { code: 'zhTW', bcp47: 'zh-TW' }
] as const

export type UiLanguage = (typeof UI_LANGUAGES)[number]['code']

export const UI_LANGUAGE_CODES: readonly UiLanguage[] = UI_LANGUAGES.map((l) => l.code)

export function bcp47Of(lang: UiLanguage): string {
  return UI_LANGUAGES.find((l) => l.code === lang)?.bcp47 ?? 'en-US'
}

export interface Settings {
  /** The language of the window. */
  uiLanguage: UiLanguage
  includePrereleases: boolean
  checkOnStart: boolean
  /** The manager's own updates. */
  autoUpdateManager: boolean
  /** Installed Spoken and official voice packs, after the catalog is checked. */
  autoUpdateContent: boolean
  startAtLogin: boolean
  minimizeToTray: boolean
  /** Where downloads are kept; empty means the app's own folder. */
  downloadsPath: string
  keepDownloads: boolean
  /** The language chosen on the Voice Packs page. */
  voiceLanguage: string
  /** The Author filter's choice per voice language: a team's slug, PAGE_AUTHOR, or ALL_AUTHORS. */
  voiceAuthors: Record<string, string>
  /** The game last looked at. */
  lastGameId: string
  /** Sending what Spoken collects to the site: 'unset' until the player answers the first-start question. */
  sharing: SharingChoice
  contributionName: string
  /**
   * `scheme://host:port`, or '' for the system proxy. Empty leaves publishing and the site going direct: Node
   * cannot read the system setting.
   */
  proxy: string
  /** The last announcement the player closed; one with a new id shows again. */
  dismissedAnnouncement: string
}

export interface AudioOutside {
  on: boolean
  /** The position a waiting or running move leads to; null with no move under way. */
  wanted: boolean | null
  /** Why it cannot be turned on, in plain words; null when it can, and while it is on, since it can always go off. */
  blocked: string | null
  /** The name of the AddOns or Interface folder when it is a link: a game the manager does not list may use it too. */
  linked: string | null
  /** With it on, the pack folders whose sound files are still in AddOns: only packs the manager installed move. */
  left: string[]
}

/** The product id of the job that moves voice files. */
export const VOICE_FILES = 'voice-files'

/** The first Spoken that looks for a pack's clips outside AddOns. */
export const AUDIO_OUTSIDE_SPOKEN = '3.17.0'

export const SHARING_CHOICES = ['unset', 'on', 'off'] as const
export const CONTRIBUTION_NAME_MAX_LENGTH = 200

export type SharingChoice = (typeof SHARING_CHOICES)[number]

/**
 * How one send ended. Failures also land in `SharingStatus.error`. `unread` lists files that
 * could not be read; they are tried again next time and do not make the send a failure.
 */
export type SendResult =
  | { outcome: 'sent'; count: number; unread?: string[] }
  /** Nothing new: no file changed, or every envelope in them was sent before. */
  | { outcome: 'nothing'; unread?: string[] }
  | { outcome: 'rate-limited'; count: number }
  | { outcome: 'failed'; count: number; error: string }

/** What the window shows of sharing. The install id stays in the main process. */
export interface SharingStatus {
  /** The last send that the site took: when, and how many lines. */
  lastSent?: { at: string; count: number }
  /** A send is running now. */
  sending: boolean
  /** Why the last attempt failed, in plain words, until one succeeds. */
  error?: string
}

export const DEFAULT_SETTINGS: Settings = {
  uiLanguage: 'enUS',
  includePrereleases: false,
  checkOnStart: true,
  autoUpdateManager: true,
  autoUpdateContent: false,
  startAtLogin: false,
  minimizeToTray: false,
  downloadsPath: '',
  keepDownloads: false,
  voiceLanguage: 'enUS',
  voiceAuthors: {},
  lastGameId: '',
  sharing: 'unset',
  contributionName: '',
  proxy: '',
  dismissedAnnouncement: ''
}

/** The Author filter's choice that shows every author. Not a slug, so no team can take it. */
export const ALL_AUTHORS = '*'
/** The author of page packs, which the channel gives no team. Not a slug, so no team can take it. */
export const PAGE_AUTHOR = ''

// ALL_AUTHORS, a team's slug, or PAGE_AUTHOR.
const AUTHOR = new RegExp(`^(\\*|${TEAM_SLUG.source.slice(1, -1)})?$`)

/** The Author choices that are a language's and an author's; null when `v` is not a record at all. */
export function cleanVoiceAuthors(v: unknown): Record<string, string> | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [lang, author] of Object.entries(v)) {
    if (LANG_CODE.test(lang) && typeof author === 'string' && AUTHOR.test(author)) out[lang] = author
  }
  return out
}

/** The settings that take only some values of their type; anything else is dropped on load. */
export const SETTING_CHOICES: Partial<Record<keyof Settings, readonly unknown[]>> = {
  uiLanguage: UI_LANGUAGE_CODES,
  sharing: SHARING_CHOICES
}

/** The release lists the catalog holds, by product id, newest first. */
export interface Catalog {
  fetchedAt: string | null
  /** The last fetch failed and this is what was kept. */
  offline: boolean
  /** Why it failed, for the log. */
  error?: string
  releases: Record<string, ReleaseInfo[]>
}

export type JobPhase =
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'installing'
  | 'done'
  | 'error'
  | 'cancelled'

export function jobEnded(job: JobProgress): boolean {
  return job.phase === 'done' || job.phase === 'error' || job.phase === 'cancelled'
}

export interface JobProgress {
  jobId: string
  gameId: string
  /** Jobs with the same one run one at a time. Set by the queue. */
  lane?: string
  productId: string
  /** A repair is an install of the version already there. */
  action: 'install' | 'repair' | 'uninstall' | 'publish' | 'move'
  phase: JobPhase
  /** Bytes of the download or upload so far and its total, unless `unit` says otherwise. */
  received: number
  total: number
  /** What `received` and `total` count when that is not bytes. */
  unit?: 'files'
  bytesPerSecond: number
  /** The version being installed. */
  version?: string
  /** Plain words for the window: the error, or "Reload or restart the game". */
  message?: string
}

export interface Snapshot {
  games: GameInstall[]
  settings: Settings
  catalog: Catalog
  community: CommunityCatalog
  products: Product[]
  /** The voice languages, today's and the channel's. */
  languages: VoiceLanguage[]
  appVersion: string
  /** The operating system the manager runs on: the window's frame and the game search differ. */
  platform: 'win32' | 'darwin' | 'linux'
  /** Where state, logs and downloads are kept. */
  dataPath: string
  /** The manager's own update, as last sent: a window opened later still shows it. */
  updater?: import('./api').UpdaterState
  sharingStatus?: SharingStatus
  /** The last progress of each job under way, and how each game's last move of voice files ended. */
  jobs?: JobProgress[]
}

export type StoreId = 'curseforge' | 'github'

/** A language admin's store settings. Secrets stay in the main process; the window sees only whether one is kept. */
export interface ContributorConfig {
  projects: Record<string, string>
  repo: string
  gameVersions: string
  hasCfToken: boolean
  hasGhToken: boolean
}

/** A store is configured with a token, and a repo for GitHub or at least one project id for CurseForge. */
export function storeConfigured(store: StoreId, c: ContributorConfig): boolean {
  if (store === 'curseforge') return c.hasCfToken && Object.keys(c.projects).length > 0
  return c.hasGhToken && c.repo !== ''
}

export interface ContributorView {
  /** Null when signed out. An account with no admin languages is still an account, so the window can say so. */
  account: { email: string; adminLangs: string[] } | null
  config: ContributorConfig
  /** A stored session the site could not confirm just now. With no account known, a sign-in is not what is missing. */
  siteUnreachable: boolean
  /** The site ended a session the user had not asked to end. */
  sessionExpired: boolean
  /** The system's keyring could not keep the session or a token, so it is held only until the Manager quits. */
  forgetsOnQuit: boolean
  /** Each store's own last run, so a run to one does not take away the links of the other. */
  lastRuns: Partial<Record<StoreId, PublishResult>>
}

export interface PublishResult {
  store: StoreId
  lang: string
  published: { folder: string; version: string; link: string }[]
  skipped: { folder: string; reason: SkipReason }[]
  failed: { folder: string; reason: string }[]
  /** A cancel or a failure of the whole run, so folders may be in none of the lists. */
  stoppedEarly: boolean
  /** Tells a new run from the same result sent again; the window reloads its rows on a new one. */
  finishedAt?: string
}

export type RowState =
  | 'unreleased'
  | 'awaiting'
  | 'live'
  | 'unchecked'
  | 'not-installed'
  | 'update-first'
  | 'linked'
  | 'no-project'

/** Why a run left a folder out: the row's state, or a store that turned out to hold the file when the upload began. */
export type SkipReason = Exclude<RowState, 'unreleased'> | 'already-there'

/** A pack zipped for an upload by hand, on CurseForge's site, when the API refuses its size. */
export interface ManualZip {
  version: string
  /** Under the data folder. */
  path: string
  name: string
  bytes: number
  /** The project's Files page in CurseForge's author console, where a file is uploaded by hand. */
  uploadUrl: string
}

export interface ReleaseRow {
  folder: string
  version?: string
  state: RowState
  link?: string
}
