// Which games a voice pack is made for. The site writes `clients` into index-v2.json and the community registry, so
// the list's name and values are a contract with it.
import { SUPPORTED_FLAVORS, type Flavor } from './types'

/** The values `clients` may hold. */
const CLIENTS: readonly Flavor[] = SUPPORTED_FLAVORS

/** What an entry with no `clients` supports: every pack published before the list existed was made for these. */
export const DEFAULT_CLIENTS: readonly Flavor[] = ['forever', 'classic_era', 'anniversary']

export interface PackClients {
  /** Absent means DEFAULT_CLIENTS. */
  clients?: readonly Flavor[]
}

/**
 * Null for a malformed list: read as DEFAULT_CLIENTS, it could offer a Retail pack to the other games. Unknown names are
 * left out, so a game added later does not hide a pack from the rest. That can leave an empty list, which must read back
 * from the saved registry or the installed pack could not be removed.
 */
export function readClients(entry: object): PackClients | null {
  const { clients } = entry as { clients?: unknown }
  if (clients === undefined) return {}
  if (!Array.isArray(clients) || !clients.every((c) => typeof c === 'string')) return null
  return { clients: CLIENTS.filter((c) => clients.includes(c)) }
}

/** The games every one of a product's folders is made for. */
export function sharedClients(entries: readonly (PackClients | undefined)[]): PackClients {
  if (entries.every((e) => !e?.clients)) return {}
  return { clients: CLIENTS.filter((c) => entries.every((e) => (e?.clients ?? DEFAULT_CLIENTS).includes(c))) }
}

export function supportsGame(product: PackClients, flavor: Flavor): boolean {
  return (product.clients ?? DEFAULT_CLIENTS).includes(flavor)
}
