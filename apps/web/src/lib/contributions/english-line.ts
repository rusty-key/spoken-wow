/**
 * The English line a reviewer picks for a greeting no step of gossip.ts could place: the client
 * never says which line is on screen, so a translation whose words BroadcastText lacks looks like
 * a line English does not have.
 *
 * The pick is `matchLineId` on the contribution, the column a readables row's page is kept in: the
 * moment's id, without `:m`/`:f`. Only a line the row's own NPC already speaks can be picked, so
 * keeping it never adds a speaker, and an NPC re-typed since its files were made still has its lines.
 */
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, clientLang } from "@/lib/lang";
import { observedFrom } from "@/lib/npc/resolve";
import { tableOf } from "@/lib/tables";

import { readable } from "./compare";
import { momentNamed } from "./known";
import { answersQuestMomentSql, momentSql } from "./naming";
import { observationMeta, type Contribution } from "./store";

type Queryable = Pick<PoolClient, "query">;

/** An English greeting, and what the contribution's language has for it. */
export type EnglishLine = {
  lineId: string;
  english: string;
  /** The language's current translation, or null where it has none. */
  current: string | null;
  /** Which versions `current` is, so replacing it can be refused once it has moved. */
  stamp: string | null;
};

/** Whether a row can carry a pick at all: a greeting sent in a language other than English. */
export function takesEnglishLine(row: Pick<Contribution, "source" | "locale" | "meta">): boolean {
  return row.source === "quests" && (clientLang(row.locale) ?? BASE_LANG) !== BASE_LANG && momentNamed(row) === null;
}

type Ask = { row: Contribution; lineId: string | null };

/** Each asked row's lines: every one its NPC speaks, or only `lineId`. Untranslated ones first. */
async function linesOf(game: Game, q: Queryable, asks: readonly Ask[]): Promise<(EnglishLine & { id: number })[]> {
  const named = asks.flatMap(({ row, lineId }) => {
    const { npcId, npcKind } = observedFrom(observationMeta(row));
    return takesEnglishLine(row) && npcId !== null ? [{ id: row.id, lang: row.locale, npcId, npcKind, lineId }] : [];
  });
  if (named.length === 0) return [];
  const { rows } = await q.query<EnglishLine & { id: number }>(
    `with spoken as (
       select distinct a."id", a."lang", ${momentSql(`s."lineId"`)} as "lineId"
         from unnest($1::int[], $2::text[], $3::int[], $4::text[], $5::text[]) as a ("id", "lang", "npcId", "npcKind", "lineId")
         join ${tableOf(game, "quest_line_speaker")} s
           on s."npcId" = a."npcId" and s."variant" = 0 and (a."npcKind" is null or s."npcType" = a."npcKind")
          and (a."lineId" is null or ${answersQuestMomentSql(`s."lineId"`, `a."lineId"`)})
     )
     select p."id", p."lineId", e."text" as "english", c."text" as "current", c."stamp"
       from spoken p
       join lateral (
         select coalesce(l."originalText", l."text") as "text" from ${tableOf(game, "quest_line")} l
          where ${answersQuestMomentSql(`l."lineId"`, `p."lineId"`)}
            and l."lang" = $6 and l."variant" = 0 and l."isCurrent" and l."source" = 'gossip'
          order by l."lineId" limit 1
       ) e on true
       cross join lateral (
         select string_agg(distinct l."text", E'\\n') as "text",
                string_agg(l."lineId" || '@' || l."version", ',' order by l."lineId") as "stamp"
           from ${tableOf(game, "quest_line")} l
          where ${answersQuestMomentSql(`l."lineId"`, `p."lineId"`)}
            and l."lang" = p."lang" and l."variant" = 0 and l."isCurrent"
       ) c
      order by c."stamp" is not null, e."text", p."lineId"`,
    [
      named.map((n) => n.id), named.map((n) => n.lang), named.map((n) => n.npcId),
      named.map((n) => n.npcKind), named.map((n) => n.lineId), BASE_LANG,
    ],
  );
  return rows.map((line) => ({ ...line, english: readable(line.english) }));
}

/** The lines a reviewer may pick for a row. `ignored` holds the line ids nobody voices. */
export async function englishLinesFor(
  game: Game,
  row: Contribution,
  ignored: { has(lineId: string): boolean } = new Set<string>(),
): Promise<EnglishLine[]> {
  const lines = await linesOf(game, db(), [{ row, lineId: null }]);
  return lines
    .filter(({ lineId }) => !ignored.has(lineId) && !(ignored.has(`${lineId}:m`) && ignored.has(`${lineId}:f`)))
    .map(({ id: _id, ...line }) => line);
}

/** What each row's pick is now, by row id. A pick with no entry is a line gone since, or no longer the NPC's. */
export async function pickedLines(
  game: Game,
  rows: readonly Contribution[],
  q: Queryable = db(),
): Promise<Map<number, EnglishLine>> {
  const asks = rows.flatMap((row) => (row.matchLineId !== null ? [{ row, lineId: row.matchLineId }] : []));
  if (asks.length === 0) return new Map();
  return new Map((await linesOf(game, q, asks)).map(({ id, ...line }) => [id, line]));
}
