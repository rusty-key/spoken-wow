/**
 * The broadcast_text tables (migration 0066): BroadcastText rows per language, and who
 * uploaded them.
 */
import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";

import type { BroadcastStatus } from "./status";

export type BroadcastRow = { id: number; text: string; text1: string };

export type RecordedTexts = { texts: number; added: number; changed: number };

const MAX_TEXT = 4_000;
const MAX_ID = 2_147_483_647;

export function isBroadcastRow(value: unknown): value is BroadcastRow {
  const row = value as Partial<BroadcastRow> | null | undefined;
  return typeof row?.id === "number" && Number.isInteger(row.id) && row.id > 0 && row.id <= MAX_ID &&
    typeof row.text === "string" && typeof row.text1 === "string" &&
    row.text.length <= MAX_TEXT && row.text1.length <= MAX_TEXT &&
    !row.text.includes("\0") && !row.text1.includes("\0") &&
    (row.text.length > 0 || row.text1.length > 0);
}

/** One row per id, the last copy winning: Postgres refuses an upsert that touches a row twice. */
export function uniqueById(rows: BroadcastRow[]): BroadcastRow[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}

/**
 * Write one upload's rows for a language, and log the upload.
 *
 * A row's text is replaced only by one from the same or a newer build: a hotfix rewrites a
 * row in place, and an upload of an old cache must not undo it. Every copy counts as an
 * observation, whichever text it carried.
 *
 * One statement: `prior` reads the rows as they were before the upsert, which is what the
 * counts are taken against. `rows` must already be unique by id.
 */
export async function recordUpload(
  game: Game,
  userId: string,
  lang: Lang,
  build: number | null,
  rows: BroadcastRow[],
): Promise<RecordedTexts> {
  const newer = (existing: string) => `($2::int is not null and (${existing} is null or $2 >= ${existing}))`;
  const [counts] = await query<RecordedTexts>(
    `with incoming as (
       select * from unnest($3::int[], $4::text[], $5::text[]) as t("id", "text", "text1")
     ),
     prior as (
       select b.* from ${tableOf(game, "broadcast_text")} b join incoming i on b."broadcastTextId" = i."id" where b."lang" = $1
     ),
     upserted as (
       insert into ${tableOf(game, "broadcast_text")} ("lang", "broadcastTextId", "text", "text1", "build")
       select $1, i."id", i."text", i."text1", $2 from incoming i
       on conflict ("lang", "broadcastTextId") do update set
         "observations" = "broadcast_text"."observations" + 1,
         "text"   = case when ${newer(`"broadcast_text"."build"`)} then excluded."text"  else "broadcast_text"."text"  end,
         "text1"  = case when ${newer(`"broadcast_text"."build"`)} then excluded."text1" else "broadcast_text"."text1" end,
         "build"  = case when ${newer(`"broadcast_text"."build"`)} then excluded."build" else "broadcast_text"."build" end,
         "updatedAt" = now()
       returning 1
     ),
     counted as (
       select (select count(*) from upserted)::int as "texts",
              (select count(*) from incoming i
                where not exists (select 1 from prior p where p."broadcastTextId" = i."id"))::int as "added",
              (select count(*) from incoming i join prior p on p."broadcastTextId" = i."id"
                where ${newer(`p."build"`)} and (p."text", p."text1") is distinct from (i."text", i."text1"))::int as "changed"
     ),
     logged as (
       insert into ${tableOf(game, "broadcast_text_upload")} ("userId", "lang", "build", "texts", "added", "changed")
       select $6, $1, $2, "texts", "added", "changed" from counted
     )
     select * from counted`,
    [lang, build, rows.map((r) => r.id), rows.map((r) => r.text), rows.map((r) => r.text1), userId],
  );
  return counts;
}

/**
 * Rows an install shared with no account, which only fill gaps; returns the ids that did. A
 * row's build stays unset so any signed-in cache can correct it. It is kept with the install
 * instead (migration 0192), the only way from a wrong row to the others its sender shared.
 * `rows` must already be unique by id.
 */
export async function recordSharedCache(
  game: Game,
  lang: Lang,
  installId: string,
  rows: (BroadcastRow & { build: number })[],
): Promise<number[]> {
  const filled = await query<{ id: number }>(
    `with incoming as (
       select * from unnest($2::int[], $3::text[], $4::text[], $5::int[]) as i ("id", "text", "text1", "build")
     ),
     filled as (
       insert into ${tableOf(game, "broadcast_text")} ("lang", "broadcastTextId", "text", "text1")
       select $1, i."id", i."text", i."text1" from incoming i
       on conflict ("lang", "broadcastTextId") do nothing
       returning "broadcastTextId"
     )
     insert into ${tableOf(game, "broadcast_text_share")} ("lang", "broadcastTextId", "installId", "build")
     select $1, i."id", $6, i."build" from incoming i join filled f on f."broadcastTextId" = i."id"
     -- A row removed as wrong leaves its share behind, and the next install fills the gap.
     on conflict ("lang", "broadcastTextId") do update
       set "installId" = excluded."installId", "build" = excluded."build", "createdAt" = now()
     returning "broadcastTextId" as "id"`,
    [lang, rows.map((row) => row.id), rows.map((row) => row.text), rows.map((row) => row.text1), rows.map((row) => row.build), installId],
  );
  return filled.map((row) => row.id);
}

/** A BroadcastText id a gossip line speaks, and how it was found (migration 0067). */
export type LineBroadcast = { id: number; matchedBy: "extract" | "text" };

/** The ids each of these lines speaks, lowest first. Lines with none are absent. */
export async function broadcastIdsFor(game: Game, lineIds: string[]): Promise<Map<string, LineBroadcast[]>> {
  const rows = await query<{ lineId: string; id: number; matchedBy: LineBroadcast["matchedBy"] }>(
    `select "lineId", "broadcastTextId" as "id", "matchedBy" from ${tableOf(game, "gossip_broadcast")}
      where "lineId" = any($1) order by "lineId", "broadcastTextId"`,
    [lineIds],
  );
  const byLine = new Map<string, LineBroadcast[]>();
  for (const { lineId, id, matchedBy } of rows) byLine.set(lineId, [...(byLine.get(lineId) ?? []), { id, matchedBy }]);
  return byLine;
}

/**
 * The other current lines of each line's moment: lines sharing one of its ids, spoken by the
 * same race and gender, and not its own player-gender rows. Lines merged into it are not
 * listed: they are no longer lines anyone browses.
 */
export async function momentSiblingsFor(game: Game, lineIds: string[]): Promise<Map<string, string[]>> {
  const rows = await query<{ lineId: string; siblings: string[] }>(
    `select a."lineId", array_agg(distinct b."lineId" order by b."lineId") as "siblings"
       from ${tableOf(game, "gossip_broadcast")} a
       join ${tableOf(game, "gossip_broadcast")} b
         on b."broadcastTextId" = a."broadcastTextId"
        and regexp_replace(b."lineId", ':[mf]$', '') <> regexp_replace(a."lineId", ':[mf]$', '')
      where a."lineId" = any($1)
        and exists (select 1 from ${tableOf(game, "quest_line")} l where l."lineId" = b."lineId" and l."isCurrent")
        and exists (select 1 from ${tableOf(game, "quest_line_speaker")} sa join ${tableOf(game, "quest_line_speaker")} sb
                       on sb."race" = sa."race" and sb."gender" = sa."gender"
                     where sa."lineId" = a."lineId" and sb."lineId" = b."lineId")
      group by a."lineId"`,
    [lineIds],
  );
  return new Map(rows.map(({ lineId, siblings }) => [lineId, siblings]));
}

/** The line a merged gossip line went into (migration 0068), or null. */
export async function mergedInto(game: Game, lineId: string): Promise<string | null> {
  const [row] = await query<{ mergedInto: string }>(
    `select "mergedInto" from ${tableOf(game, "gossip_merge")} where "lineId" = $1`,
    [lineId],
  );
  return row?.mergedInto ?? null;
}

/**
 * Each gossip line with an id, and whether the world database named one (extract) or only its
 * English text matched (text). A line absent from the map has none.
 */
export async function broadcastStatuses(game: Game): Promise<Map<string, Exclude<BroadcastStatus, "none">>> {
  const rows = await query<{ lineId: string; extract: boolean }>(
    `select "lineId", bool_or("matchedBy" = 'extract') as "extract" from ${tableOf(game, "gossip_broadcast")} group by "lineId"`,
  );
  return new Map(rows.map(({ lineId, extract }) => [lineId, extract ? "extract" : "text"]));
}

/**
 * How many of these rows say exactly what English says under the same id.
 *
 * A cache is per client language, and the folder it sits in is the only sign of which; an
 * English cache sent as German would file English text as German's. Rows that read
 * identically in both languages are rare outside names and punctuation.
 */
async function sameAsEnglish(game: Game, rows: BroadcastRow[]): Promise<{ compared: number; same: number }> {
  const found = await query<{ compared: number; same: number }>(
    `select count(*)::int as "compared",
            count(*) filter (where e."text" = t."text" and e."text1" = t."text1")::int as "same"
       from unnest($1::int[], $2::text[], $3::text[]) as t("id", "text", "text1")
       join ${tableOf(game, "broadcast_text")} e on e."lang" = $4 and e."broadcastTextId" = t."id"`,
    [rows.map((r) => r.id), rows.map((r) => r.text), rows.map((r) => r.text1), BASE_LANG],
  );
  return found[0] ?? { compared: 0, same: 0 };
}

// Below this many rows English also has, a match rate says nothing.
const MIN_COMPARED = 3;

export async function readsLikeEnglish(game: Game, lang: Lang, rows: BroadcastRow[]): Promise<boolean> {
  if (lang === BASE_LANG || rows.length < MIN_COMPARED) return false;
  const { compared, same } = await sameAsEnglish(game, rows);
  return compared >= MIN_COMPARED && same * 2 > compared;
}
