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
import { BASE_LANG, clientLang } from "@/lib/lang";
import { sexOf } from "@/lib/npc/npc";
import { zoneSeed } from "@/lib/places/tools";
import { tableOf } from "@/lib/tables";


/** A zone the filter offers, by its zone map. */
export type QuestZone = { uiMapID: number; name: string };

export const VOUCHERS = 2;

// The world and the two continents: the addon walks a map up to a zone and stops below them.
const NOT_ZONES = new Set([947, 1414, 1415]);

/** Every zone a sighting may name, by uiMapID: the places seed's. */
export const KNOWN_ZONES: ReadonlyMap<number, string> = new Map(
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
  // The envelope is unauthenticated, so a body for an NPC with no type is suggested to the site
  // admin, not answered: the next pack would voice the NPC by that answer.
  const bodied = sightings.filter((s) => s.npcType === "creature" && s.body);
  if (bodied.length > 0) {
    await query(
      `with "seen" as (
         select distinct i, r, x
           from unnest($1::int[], $2::text[], $3::text[], $4::int[]) as s (i, r, g, x)
           join ${tableOf(game, "gender")} t on t."race" = r and t."gender" = g
           left join ${tableOf(game, "npc")} n on n."npcKind" = 'creature' and n."npcId" = i
          where x is not null and n."race" is null and n."provenance" is distinct from 'none'
       ), "added" as (
         insert into ${tableOf(game, "npc")} ("npcKind", "npcId", "provenance")
         select distinct 'creature', i, 'client' from "seen"
         on conflict do nothing
       )
       insert into ${tableOf(game, "npc_body_suggestion")} ("npcKind", "npcId", "race", "sex")
       select 'creature', i, r, x from "seen"
       on conflict do nothing`,
      [bodied.map((s) => s.npcId), bodied.map((s) => s.body!.race), bodied.map((s) => s.body!.gender),
        bodied.map((s) => sexOf(s.body!.gender))],
    );
  }
  await suggestNames(game, sightings);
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

/**
 * Puts the name a client showed on the waiting suggestions of an NPC with no name. The first one
 * sent stays, except that an English one replaces another language's.
 */
async function suggestNames(game: Game, sightings: readonly Sighting[]): Promise<void> {
  const named = sightings.flatMap(({ npcType, npcId, name, locale }) => {
    const lang = locale ? clientLang(locale) : null;
    return npcType === "creature" && name && lang ? [{ npcId, name, lang }] : [];
  });
  if (named.length === 0) return;
  await query(
    `update ${tableOf(game, "npc_body_suggestion")} b
        set "name" = s."name", "nameLang" = s."lang", "updatedAt" = now()
       from (select distinct on (i) i as "npcId", n as "name", l as "lang"
               from unnest($1::int[], $2::text[], $3::text[]) as t (i, n, l)
              order by i, l <> '${BASE_LANG}') s
      where b."npcKind" = 'creature' and b."npcId" = s."npcId" and b."status" = 'new'
        and (b."name" is null or (b."nameLang" <> '${BASE_LANG}' and s."lang" = '${BASE_LANG}'))
        and not exists (select 1 from ${tableOf(game, "entity_name")} e
                         where e."kind" = 'creature' and e."entityId" = b."npcId"::text and e."isCurrent")`,
    [named.map((s) => s.npcId), named.map((s) => s.name), named.map((s) => s.lang)],
  );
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
