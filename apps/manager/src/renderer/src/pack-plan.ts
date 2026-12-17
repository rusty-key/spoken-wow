// What a pack row shows and which products its buttons act on: one product, or a team's quests parts.
import type { InstallState, Product, ProductStatus } from '@shared/types'

export interface RowPlan {
  /** Every product whose jobs the row shows. */
  ids: string[]
  /** The badge's state; null shows none. */
  state: InstallState | null
  /** Something is on disk. */
  present: boolean
  /** Something has a release. */
  released: boolean
  needsSpoken: boolean
  install: string[]
  update: string[]
  repair: string[]
  remove: string[]
}

type Lookup = (productId: string) => ProductStatus | undefined
type Released = (productId: string) => boolean

const stateOf = (status: ProductStatus | undefined): InstallState => status?.state ?? 'not-installed'

/** Installed by hand with no version: a repair would not know which release to fetch. */
const repairable = (status: ProductStatus | undefined, released: boolean): boolean =>
  released && stateOf(status) !== 'not-installed' && (stateOf(status) !== 'unknown' || !!status?.installedVersion)

const updatable = (status: ProductStatus | undefined, released: boolean): boolean =>
  stateOf(status) === 'update-available' || (stateOf(status) === 'unknown' && released)

export function singlePlan(productId: string, status: ProductStatus | undefined, released: boolean): RowPlan {
  const s = stateOf(status)
  const present = s !== 'not-installed'
  const own = (ok: boolean): string[] => (ok && s !== 'linked' ? [productId] : [])
  return {
    ids: [productId],
    state: present ? s : null,
    present,
    released,
    needsSpoken: !!status?.needsSpoken,
    install: own(!present && released),
    update: own(updatable(status, released)),
    repair: own(repairable(status, released)),
    remove: own(present)
  }
}

/** The badge of several parts: the one that asks most of the player. */
const WORST: InstallState[] = ['linked', 'update-available', 'unknown', 'ahead', 'up-to-date']

export interface QuestsPlan extends RowPlan {
  ticked: ReadonlySet<string>
  chosen: Product[]
  /** Every part is ticked. */
  whole: boolean
  /** Ticked parts on disk. */
  installed: Product[]
  /** The bundle stands for the ticked parts: it is installed, or every part is ticked and none installed. */
  viaBundle: boolean
  /** Each part's state, the bundle's when the bundle is installed. */
  partState: (p: Product) => InstallState
}

/**
 * A team's quests over the ticked parts; with none given, the parts on disk, else all of them. With every part ticked
 * and none installed, Install takes the bundle: one download instead of four.
 */
export function questsPlan(bundle: Product | null, sides: readonly Product[], given: ReadonlySet<string> | null, statusOf: Lookup, released: Released): QuestsPlan {
  const bundleStatus = bundle ? statusOf(bundle.id) : undefined
  // The bundle's folders are its parts' folders, so an installed bundle is every part installed.
  const bundleOn = stateOf(bundleStatus) !== 'not-installed'
  const partStatus = (p: Product): ProductStatus | undefined => (bundleOn ? bundleStatus : statusOf(p.id))
  const partState = (p: Product): InstallState => stateOf(partStatus(p))
  const onDisk = sides.filter((p) => partState(p) !== 'not-installed')
  const ticked = given ?? new Set((onDisk.length > 0 ? onDisk : sides).map((p) => p.id))
  const chosen = sides.filter((p) => ticked.has(p.id))
  const whole = chosen.length === sides.length
  const installed = chosen.filter((p) => partState(p) !== 'not-installed')
  const missing = chosen.filter((p) => partState(p) === 'not-installed' && released(p.id))
  const states = installed.map(partState)
  const linked = states.includes('linked')
  const bundleReleased = !!bundle && released(bundle.id)
  const fresh = whole && installed.length === 0 && bundleReleased
  const ids = (ps: readonly Product[]): string[] => (linked ? [] : ps.map((p) => p.id))
  const pick = (test: (status: ProductStatus | undefined, released: boolean) => boolean): string[] => {
    if (bundleOn) return test(bundleStatus, bundleReleased) && !linked ? [bundle!.id] : []
    return ids(installed.filter((p) => test(statusOf(p.id), released(p.id))))
  }
  const all = installed.length === chosen.length && chosen.length > 0
  return {
    ids: [...(bundle ? [bundle.id] : []), ...sides.map((p) => p.id)],
    ticked,
    chosen,
    whole,
    installed,
    viaBundle: bundleOn || fresh,
    partState,
    state: all ? (WORST.find((s) => states.includes(s)) ?? 'up-to-date') : linked ? 'linked' : null,
    present: installed.length > 0,
    released: sides.some((p) => released(p.id)) || bundleReleased,
    needsSpoken: [bundle, ...chosen].some((p) => !!p && !!statusOf(p.id)?.needsSpoken),
    install: linked || bundleOn ? [] : fresh ? [bundle!.id] : ids(missing),
    update: pick(updatable),
    repair: pick(repairable),
    // Removing the bundle takes every part, so it waits until every part is ticked.
    remove: bundleOn ? (whole && !linked ? [bundle!.id] : []) : ids(installed)
  }
}
