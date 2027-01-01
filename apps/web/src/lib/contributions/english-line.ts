/**
 * The English line a reviewer picks for a greeting or a follow-up whose words BroadcastText lacks. The pick is the
 * contribution's `matchLineId`, without `:m`/`:f`. Only a line the row's own NPC already speaks can be
 * picked, so keeping it never adds a speaker.
 */
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, clientLang } from "@/lib/lang";
import { observedFrom } from "@/lib/npc/resolve";
import { tableOf } from "@/lib/tables";

import { readable } from "./compare";
import { isFollowup } from "./contributions";
import { momentNamed } from "./known";
import { answersQuestMomentSql, momentSql, spokenSourceSql } from "./naming";
import { observationMeta, type Contribution } from "./store";

type Queryable = Pick<PoolClient, "query">;

export type EnglishLine = {
  lineId: string;
  english: string;
  /** The contribution language's translation, or null where it has none. */
  current: string | null;
  /** `current` as its separate texts: two where it is split by player gender and the sides differ. */
  wordings: string[];
  /** Which versions `current` is, so replacing it can be refused once it has moved. */
  stamp: string | null;
};

/** Whether a row can carry a pick at all: a greeting or a follow-up sent in a language other than English. */
export function takesEnglishLine(row: Pick<Contribution, "source" | "locale" | "meta">): boolean {
  return row.source === "quests" && (clientLang(row.locale) ?? BASE_LANG) !== BASE_LANG && momentNamed(row) === null;
}

/** Each row's lines, untranslated ones first: every one its NPC speaks, or with `picked` only the row's pick. */
async function linesOf(
  game: Game,
  q: Queryable,
  rows: readonly Contribution[],
  { picked }: { picked: boolean },
): Promise<(EnglishLine & { id: number })[]> {
  const named = rows.flatMap((row) => {
    const { npcId, npcKind } = observedFrom(observationMeta(row));
    return takesEnglishLine(row) && npcId !== null ? [{ id: row.id, lang: row.locale, npcId, npcKind, lineId: row.matchLineId, followup: isFollowup(row) }] : [];
  });
  if (named.length === 0) return [];
  // Its own condition: with `a."lineId" is null or`, no index serves the join.
  const onlyPick = picked ? `and ${answersQuestMomentSql(`s."lineId"`, `a."lineId"`)}` : "";
  const { rows: lines } = await q.query<Omit<EnglishLine, "current" | "wordings"> & { id: number; wordings: string[] | null }>(
    `with spoken as (
       select distinct a."id", a."lang", a."followup", ${momentSql(`s."lineId"`)} as "lineId"
         from unnest($1::int[], $2::text[], $3::int[], $4::text[], $5::text[], $7::boolean[])
           as a ("id", "lang", "npcId", "npcKind", "lineId", "followup")
         join ${tableOf(game, "quest_line_speaker")} s
           on s."npcId" = a."npcId" and s."variant" = 0 and (a."npcKind" is null or s."npcType" = a."npcKind")
          ${onlyPick}
     )
     select p."id", p."lineId", e."text" as "english", c."wordings", c."stamp"
       from spoken p
       join lateral (
         select coalesce(l."originalText", l."text") as "text" from ${tableOf(game, "quest_line")} l
          where ${answersQuestMomentSql(`l."lineId"`, `p."lineId"`)}
            and l."lang" = $6 and l."variant" = 0 and l."isCurrent"
            and ${spokenSourceSql(`l."source"`, `p."followup"`)}
          order by l."lineId" limit 1
       ) e on true
       cross join lateral (
         select array_agg(distinct l."text") as "wordings",
                string_agg(l."lineId" || '@' || l."version", ',' order by l."lineId") as "stamp"
           from ${tableOf(game, "quest_line")} l
          where ${answersQuestMomentSql(`l."lineId"`, `p."lineId"`)}
            and l."lang" = p."lang" and l."variant" = 0 and l."isCurrent"
       ) c
      order by c."stamp" is not null, e."text", p."lineId"`,
    [
      named.map((n) => n.id), named.map((n) => n.lang), named.map((n) => n.npcId),
      named.map((n) => n.npcKind), named.map((n) => n.lineId), BASE_LANG,
      named.map((n) => n.followup),
    ],
  );
  return lines.map((line) => {
    const wordings = (line.wordings ?? []).map(readable);
    return { ...line, english: readable(line.english), current: wordings.length > 0 ? wordings.join("\n") : null, wordings };
  });
}

/** The lines a reviewer may pick for a row. `ignored` holds the line ids nobody voices. */
export async function englishLinesFor(
  game: Game,
  row: Contribution,
  ignored: { has(lineId: string): boolean } = new Set<string>(),
): Promise<EnglishLine[]> {
  const lines = await linesOf(game, db(), [row], { picked: false });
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
  const picked = rows.filter((row) => row.matchLineId !== null);
  return new Map((await linesOf(game, q, picked, { picked: true })).map(({ id, ...line }) => [id, line]));
}
