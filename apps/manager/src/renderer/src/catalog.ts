// Small readers over the snapshot: releases, statuses, flavors, languages.
import { jobEnded, type Catalog, type Flavor, type JobProgress, type ProductStatus, type ReleaseInfo } from '@shared/types'
import { supportsGame } from '@shared/clients'
import { compareVersions } from '@shared/version'
import { languageName } from '@shared/products'
import type { State } from './store'

/** The releases of a product the player may see, newest first. */
export function releasesFor(catalog: Catalog, productId: string, includePrereleases: boolean): ReleaseInfo[] {
  const list = (catalog.releases[productId] ?? []).filter((r) => includePrereleases || !r.prerelease)
  return [...list].sort((a, b) => -(compareVersions(a.version, b.version) ?? 0))
}

export function statusOf(state: State, gameId: string, productId: string): ProductStatus | undefined {
  return state.statuses[gameId]?.find((s) => s.productId === productId)
}

export function installedIds(statuses: readonly ProductStatus[] | undefined): Set<string> {
  return new Set((statuses ?? []).filter((s) => s.state !== 'not-installed').map((s) => s.productId))
}

/** The newest release for a product on a game: the status's, else the catalog's. None for a pack not made for the game. */
export function latestOf(state: State, gameId: string, productId: string): ReleaseInfo | undefined {
  const game = state.games.find((g) => g.id === gameId)
  const product = state.products.find((p) => p.id === productId)
  if (game && product && !supportsGame(product, game.flavor)) return undefined
  return statusOf(state, gameId, productId)?.latest ?? releasesFor(state.catalog, productId, state.settings.includePrereleases)[0]
}

export interface FlavorLook {
  /** Plain name, for labels. */
  name: string
  /** The game's label as the manager lists it, for a game that was not found. */
  label: string
  /** CSS colours: the tint of the art, the dark end and the glow of the wordmark. */
  from: string
  to: string
  glow: string
}

const LOOKS: Record<Flavor, FlavorLook> = {
  forever: { name: 'Forever', label: 'WoW: Forever', from: '#1d6f8f', to: '#0b2a3a', glow: '#f0c25a' },
  classic_era: { name: 'Classic Era', label: 'WoW: Classic Era', from: '#9a5a1c', to: '#33200f', glow: '#f2b04a' },
  anniversary: { name: 'Anniversary', label: 'WoW: Anniversary', from: '#a23a58', to: '#2e1020', glow: '#f4bb78' },
  retail: { name: 'Retail', label: 'WoW: Retail', from: '#4a3fa8', to: '#150f38', glow: '#b9a2ff' }
}

export const flavorLook = (flavor: Flavor): FlavorLook => LOOKS[flavor]

const TAGS: Record<string, string> = {
  enUS: 'EN',
  deDE: 'DE',
  esES: 'ES',
  esMX: 'MX',
  frFR: 'FR',
  ptBR: 'PT',
  ruRU: 'RU',
  koKR: 'KO',
  zhCN: 'ZH-CN',
  zhTW: 'ZH-TW'
}

// A language the table lacks shows its first two letters: JA, not JAJP.
export const langTag = (code: string): string => TAGS[code] ?? code.slice(0, 2).toUpperCase()
export { languageName }

type ActiveJob = JobProgress & { phase: 'queued' | 'downloading' | 'verifying' | 'extracting' | 'installing' }

/** A job that is still going: it takes the place of a button. */
export function jobBusy(job: JobProgress | undefined): job is ActiveJob {
  return !!job && !jobEnded(job)
}

/** Null while there is no total to measure against. */
export function runPercent(job: JobProgress): number | null {
  return job.total > 0 ? Math.min(100, Math.floor((job.received / job.total) * 100)) : null
}

/** One job after another: two at once would race over the same AddOns folder. */
export async function inSequence(ids: readonly string[], fn: (id: string) => Promise<unknown>): Promise<void> {
  for (const id of ids) await fn(id)
}
