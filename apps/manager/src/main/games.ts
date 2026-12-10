// Finds World of Warcraft installs: the registry, Battle.net's product list, the usual folders,
// and folders the player added by hand. One GameInstall per flavor folder, and only for the game
// versions Spoken runs on (SUPPORTED_FLAVORS): Retail, Classic and the PTRs and betas never appear.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FLAVOR_FOLDER_LIST, SUPPORTED_FLAVORS, type Flavor, type GameInstall } from '../shared/types'
import { foldsCase, samePath } from './guard'
import { t } from './i18n'
import { loadPackScanner } from './pack-scanner'
import { loadState, log, updateState } from './state'

// ---------------------------------------------------------------- tables

/** `_forever_` -> `forever`; null for anything that is not a game version Spoken runs on. */
export function flavorOfFolder(name: string): Flavor | null {
  const lower = name.toLowerCase()
  return SUPPORTED_FLAVORS.find((f) => `_${f}_` === lower) ?? null
}

/** Any Blizzard flavor folder, supported or not: `_retail_`, `_classic_ptr_`, ... */
function isFlavorFolderName(name: string): boolean {
  return /^_[a-z0-9_]+_$/i.test(name)
}

const LABELS: Record<Flavor, string> = {
  forever: 'WoW: Forever',
  classic_era: 'WoW: Classic Era',
  anniversary: 'WoW: Anniversary'
}

export function labelFor(flavor: Flavor): string {
  return LABELS[flavor]
}

/** Where the ended WoW: Forever beta was installed; the released game is in `_forever_` beside it. */
const FOREVER_BETA_FOLDER = '_classic_beta_'

/** What to tell a player who picked a game Spoken does not run on. */
export function notSupportedMessage(folder: string): string {
  // A player who knew _classic_beta_ as Forever would otherwise read this as a contradiction.
  if (folder.toLowerCase() === FOREVER_BETA_FOLDER) return t('games.betaEnded', { folder })
  return t('games.notSupported', { folder })
}

/** First 12 hex digits of sha1 of the root, lower-cased where the file system ignores case (Windows, macOS). */
export function gameIdFor(root: string, platform: NodeJS.Platform = process.platform): string {
  return createHash('sha1')
    .update(foldsCase(platform) ? root.toLowerCase() : root)
    .digest('hex')
    .slice(0, 12)
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory()
  } catch {
    return false
  }
}

/** The real-cased names inside a folder, or null. */
async function names(p: string): Promise<string[] | null> {
  try {
    return await fs.promises.readdir(p)
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- flavor folders

export async function describeFlavorFolder(
  flavorPath: string,
  source: 'auto' | 'manual',
  platform: NodeJS.Platform = process.platform
): Promise<GameInstall | null> {
  return (await describeFlavorFolders([flavorPath], source, platform))[0] ?? null
}

async function describeFlavorFolders(
  paths: string[],
  source: 'auto' | 'manual',
  platform: NodeJS.Platform
): Promise<GameInstall[]> {
  const candidates = paths.flatMap((input) => {
    const root = path.resolve(input)
    const flavorFolder = path.basename(root)
    const flavor = flavorOfFolder(flavorFolder)
    return flavor ? [{ root, flavorFolder, flavor }] : []
  })
  if (candidates.length === 0) return []
  const probes = await loadPackScanner().probeGameInstalls(
    candidates.map(({ root, flavor }) => ({ root, defaultProduct: `wow_${flavor}` }))
  )
  return probes.map(({ index, addOnsPath, product, gameVersion, writable }) => {
    const { root, flavorFolder, flavor } = candidates[index]!
    return {
      id: gameIdFor(root, platform),
      root,
      addOnsPath,
      flavorFolder,
      flavor,
      product,
      label: labelFor(flavor),
      ...(gameVersion ? { gameVersion } : {}),
      source,
      writable
    }
  })
}

function notWowMessage(platform: NodeJS.Platform): string {
  const addOns = platform === 'win32' ? 'Interface\\AddOns' : 'Interface/AddOns'
  return t('games.notWow', { flavors: FLAVOR_FOLDER_LIST, addOns })
}

/**
 * Turns a folder the player (or the registry) named into flavor folders: a game folder gives
 * every supported flavor it holds, a flavor folder or an AddOns folder gives that one. A flavor
 * folder of a game Spoken does not run on is refused in plain words.
 */
export async function resolveGamePath(
  input: string,
  source: 'auto' | 'manual',
  platform: NodeJS.Platform = process.platform
): Promise<{ games: GameInstall[]; error?: string }> {
  const NOT_WOW_MESSAGE = notWowMessage(platform)
  const cleaned = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/, '$1') : ''
  if (cleaned === '') return { games: [], error: t('games.chooseFirst') }
  const abs = path.resolve(cleaned)
  if (!(await isDir(abs))) return { games: [], error: t('games.notThere') }

  const base = path.basename(abs)
  const parent = path.dirname(abs)
  let flavorFolder: string | null = null
  let candidates: string[] = []

  if (base.toLowerCase() === 'addons' && path.basename(parent).toLowerCase() === 'interface') {
    flavorFolder = path.dirname(parent)
  } else if (base.toLowerCase() === 'interface') {
    flavorFolder = parent
  } else if (isFlavorFolderName(base)) {
    flavorFolder = abs
  }

  if (flavorFolder) {
    const name = path.basename(flavorFolder)
    if (!flavorOfFolder(name)) return { games: [], error: isFlavorFolderName(name) ? notSupportedMessage(name) : NOT_WOW_MESSAGE }
    candidates = [flavorFolder]
  } else {
    const entries = (await names(abs)) ?? []
    for (const f of SUPPORTED_FLAVORS) {
      const real = entries.find((n) => n.toLowerCase() === `_${f}_`)
      if (real) candidates.push(path.join(abs, real))
    }
    if (candidates.length === 0) {
      const other = entries.find((n) => n.toLowerCase() === FOREVER_BETA_FOLDER) ?? entries.find((n) => isFlavorFolderName(n))
      return { games: [], error: other ? notSupportedMessage(other) : NOT_WOW_MESSAGE }
    }
  }

  const games = await describeFlavorFolders(candidates, source, platform)
  return games.length > 0 ? { games } : { games: [], error: NOT_WOW_MESSAGE }
}

// ---------------------------------------------------------------- where to look

export interface DiscoveryOptions {
  /** Default: the running platform. Tests pass another one to run its logic on any machine. */
  platform?: NodeJS.Platform
  /** Default: the player's home folder. */
  homedir?: string
  /** What `/` means: tests point it at a temp folder. Default `/`. */
  fsRoot?: string
  /** The WINEPREFIX variable. Default: the process's. */
  winePrefix?: string | undefined
  /** Longest time the folder search may take, in milliseconds. Default 4000. */
  budgetMs?: number
}

function discoveryOptions(options: DiscoveryOptions, prefixesOnly: boolean) {
  const wine = options.winePrefix ?? process.env.WINEPREFIX
  return {
    platform: options.platform ?? process.platform,
    home: path.resolve(options.homedir ?? os.homedir()),
    root: path.resolve(options.fsRoot ?? '/'),
    winePrefix: wine ? path.resolve(wine) : undefined,
    budgetMs: options.budgetMs ?? 4000,
    prefixesOnly
  }
}

export function parseProductDb(data: Buffer): string[] {
  return loadPackScanner().parseProductDb(data)
}

export function discoverUnixPaths(options: DiscoveryOptions = {}): Promise<string[]> {
  return loadPackScanner().discoverGamePaths(discoveryOptions(options, true))
}

export function findCandidatePaths(options: DiscoveryOptions = {}): Promise<string[]> {
  return loadPackScanner().discoverGamePaths(discoveryOptions(options, false))
}

// ---------------------------------------------------------------- the list

export interface ScanOptions {
  /** Used instead of the registry and default-folder search (tests). */
  autoPaths?: string[]
  /** Default: the running platform. */
  platform?: NodeJS.Platform
  /** Where the default-folder search looks, for tests; ignored when autoPaths is given. */
  discovery?: DiscoveryOptions
}

/** Auto-found installs (minus the ones the player removed), then the manual ones. */
export async function scanGames(dataPath: string, options: ScanOptions = {}): Promise<GameInstall[]> {
  let state = loadState(dataPath)
  const platform = options.platform ?? process.platform
  // A game saved by an earlier run that Spoken does not run on is forgotten (nothing on disk is
  // touched). A saved Forever beta gives way to the `_forever_` folder beside it, if there is one.
  const keep: string[] = []
  for (const p of state.manualGames) {
    const name = path.basename(p)
    const beta = name.toLowerCase() === FOREVER_BETA_FOLDER
    const released = beta ? ((await names(path.dirname(p))) ?? []).find((n) => n.toLowerCase() === '_forever_') : undefined
    const kept = beta ? released && path.join(path.dirname(p), released) : flavorOfFolder(name) === null && isFlavorFolderName(name) ? undefined : p
    if (kept && !keep.some((k) => samePath(k, kept, platform))) keep.push(kept)
  }
  if (keep.length !== state.manualGames.length || keep.some((p, i) => p !== state.manualGames[i])) {
    log(`Saved game folders went from ${state.manualGames.length} to ${keep.length}: the ones Spoken does not run on are forgotten, a Forever beta moves to _forever_.`)
    state = updateState(dataPath, (st) => {
      st.manualGames = keep
    })
  }
  const hidden = new Set(state.hiddenGames)
  const found = new Map<string, GameInstall>()
  const candidates = options.autoPaths ?? (await findCandidatePaths({ ...options.discovery, platform }))
  for (const p of candidates) {
    const { games } = await resolveGamePath(p, 'auto', platform)
    for (const g of games) if (!hidden.has(g.id) && !found.has(g.id)) found.set(g.id, g)
  }
  for (const p of state.manualGames) {
    const { games } = await resolveGamePath(p, 'manual', platform)
    for (const g of games) if (!found.has(g.id)) found.set(g.id, g)
  }
  const list = [...found.values()]
  log(`Scan found ${list.length} game install${list.length === 1 ? '' : 's'}.`)
  return list
}

/** Adds a game folder, a flavor folder or an AddOns folder; remembers each flavor folder it resolves to. */
export async function addGame(
  dataPath: string,
  input: string,
  platform: NodeJS.Platform = process.platform
): Promise<{ games: GameInstall[]; error?: string }> {
  const res = await resolveGamePath(input, 'manual', platform)
  if (res.error || res.games.length === 0) return res
  updateState(dataPath, (s) => {
    for (const g of res.games) {
      if (!s.manualGames.some((m) => samePath(m, g.root, platform))) s.manualGames.push(g.root)
      s.hiddenGames = s.hiddenGames.filter((id) => id !== g.id)
    }
  })
  return res
}

/** Takes an install off the list: a manual one is forgotten, an auto-found one is hidden. */
export function removeGame(dataPath: string, game: GameInstall, platform: NodeJS.Platform = process.platform): void {
  updateState(dataPath, (s) => {
    s.manualGames = s.manualGames.filter((m) => !samePath(m, game.root, platform))
    if (game.source === 'auto' && !s.hiddenGames.includes(game.id)) s.hiddenGames.push(game.id)
  })
}
