// Which games a voice pack is made for: the one place that knows the `clients` list of a pack's entry, in the
// channel's index-v2.json and in the community registry alike. The site writes that list, so its name and values
// are a contract with it.
import { SUPPORTED_FLAVORS, type Flavor } from './types'

/** The values `clients` may hold are the flavors: `forever`, `classic_era`, `anniversary`, `retail`. */
const CLIENTS: readonly Flavor[] = SUPPORTED_FLAVORS

/** What an entry with no `clients` supports: every pack published before the list existed was made for these. */
export const DEFAULT_CLIENTS: readonly Flavor[] = ['forever', 'classic_era', 'anniversary']

export interface PackClients {
  /** The games the pack is made for; absent when its entry has no list, which means DEFAULT_CLIENTS. */
  clients?: readonly Flavor[]
}

/**
 * The `clients` of an untrusted entry, or null when it is there but is no list of names: such a pack cannot be placed,
 * and reading it as DEFAULT_CLIENTS could offer a Retail pack to the other games. A name this Manager does not know is
 * left out, so a game added later does not hide the pack from the games it also names. An empty list is a pack for no
 * game this Manager knows: that is what such a pack is saved as, and it must read back so it can still be removed.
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

/** Whether a pack may be offered to and installed on a game. Spoken itself runs on every supported game. */
export function supportsGame(pack: PackClients & { kind?: string }, flavor: Flavor): boolean {
  return pack.kind === 'addon' || (pack.clients ?? DEFAULT_CLIENTS).includes(flavor)
}
