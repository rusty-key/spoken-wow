/**
 * Where players met each NPC, from the `seen` envelopes their uploads carry
 * (lib/contributions/sighting.ts): the game's own answer to which zone a speaker stands in, for
 * the zone filter (matchingLines in lib/search.ts).
 *
 * A zone counts for an NPC once VOUCHERS uploaders have sent it: one player's file, sent again
 * after every logout, is one voice. Not a defence against someone set on poisoning it, which
 * would take many accounts, and the filter is worth nothing to them.
 */
import "server-only";

import type { Sighting } from "@/lib/contributions/sighting";
import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import { zoneSeed } from "@/lib/places/tools";
import { tableOf } from "@/lib/tables";


/** A zone the filter offers, by its zone map. */
export type QuestZone = { uiMapID: number; name: string };

export const VOUCHERS = 2;

// The world and the two continents: the addon walks a map up to a zone and stops below them.
const NOT_ZONES = new Set([947, 1414, 1415]);

/** Every zone a sighting may name, by uiMapID: the places seed's. */
const KNOWN_ZONES: ReadonlyMap<number, string> = new Map(
  Object.entries(zoneSeed).flatMap(([id, row]) =>
    /^\d+$/.test(id) && !Array.isArray(row) && !NOT_ZONES.has(Number(id)) ? [[Number(id), row.name] as const] : [],
  ),
);

/**
 * Who vouches for a sighting: the account, else the Manager's install, else this upload alone. No
 * address is kept, so an anonymous file uploaded twice counts twice: it takes the page, by hand.
 */
export function uploaderOf({ userId, installId }: { userId: string | null; installId: string | null }): string {
  if (userId) return `user:${userId}`;
  if (installId) return `install:${installId}`;
  return `upload:${crypto.randomUUID()}`;
}

/** Stores what one uploader saw, each NPC and zone once. A zone no list knows is dropped. Returns the rows new. */
export async function recordSightings(
  game: Game,
  sightings: readonly Sighting[],
  uploader: string,
): Promise<number> {
  const types: string[] = [];
  const ids: number[] = [];
  const zones: number[] = [];
  for (const sighting of sightings) {
    for (const zone of sighting.zones) {
      if (!KNOWN_ZONES.has(zone)) continue;
      types.push(sighting.npcType);
      ids.push(sighting.npcId);
      zones.push(zone);
    }
  }
  if (zones.length === 0) return 0;
  const rows = await query<{ npcId: number }>(
    `insert into ${tableOf(game, "npc_sighting")} ("npcType", "npcId", "uiMapID", "uploader")
     select t, i, z, $4 from unnest($1::text[], $2::int[], $3::int[]) as s (t, i, z)
     on conflict do nothing
     returning "npcId"`,
    [types, ids, zones, uploader],
  );
  return rows.length;
}

// Read by every zone search and, through the facets, every search: a sighting vouched for a minute
// late is fine, and the whole table is aggregated once a minute rather than per keystroke.
const TTL_MS = 60_000;
type Vouched = { sightings: Map<string, number[]>; zones: readonly QuestZone[] };
const vouched = new Map<Game, { at: number; value: Promise<Vouched> }>();

function load(game: Game, now: number): Promise<Vouched> {
  const held = vouched.get(game);
  if (held && now - held.at <= TTL_MS) return held.value;
  const value = query<{ npcType: string; npcId: number; zones: number[] }>(
    `select "npcType", "npcId", array_agg("uiMapID" order by "uiMapID") as "zones"
       from (select "npcType", "npcId", "uiMapID" from ${tableOf(game, "npc_sighting")}
              group by 1, 2, 3 having count(*) >= $1) as "vouched"
      group by 1, 2`,
    [VOUCHERS],
  )
    .then((rows) => {
      const sightings = new Map(rows.map((row) => [`${row.npcType}:${row.npcId}`, row.zones]));
      // recordSightings kept only known zones, so each has its name.
      const ids = new Set(rows.flatMap((row) => row.zones));
      const zones = [...ids].map((uiMapID) => ({ uiMapID, name: KNOWN_ZONES.get(uiMapID) ?? String(uiMapID) }));
      return { sightings, zones: zones.sort((a, b) => a.name.localeCompare(b.name)) };
    })
    .catch(() => ({ sightings: new Map<string, number[]>(), zones: [] }));
  vouched.set(game, { at: now, value });
  return value;
}

/** npcKey -> the zones VOUCHERS uploaders agree it stands in, by uiMapID. An outage reads as none. */
export async function confirmedSightings(game: Game, now = Date.now()): Promise<Map<string, number[]>> {
  return (await load(game, now)).sightings;
}

/** The zones the filter offers, by name: those some vouched sighting names, so no choice selects nothing. */
export async function offeredZones(game: Game, now = Date.now()): Promise<readonly QuestZone[]> {
  return (await load(game, now)).zones;
}
