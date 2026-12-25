/**
 * Lines this project has decided never to voice.
 *
 * The war-effort tallies read "$2113w", a counter the game expands against a live server, so
 * no take of them can ever be right. Quest 1 is Blizzard's own test quest. Neither is a text
 * defect an override could fix, and neither should sit in a search, a queue or the module.
 *
 * Keyed on lineId, unlike overrides.ts - see the header of migration 0017 for why a decision
 * about a line cannot be recorded against the file it happens to share with another.
 *
 * Read on every search, so it is memoised the way overrides are: whole table behind a
 * count-and-timestamp stamp, because there are tens of these rather than thousands and pm2
 * runs two workers that must not disagree about what is hidden.
 *
 * An ignore in one language is that language's team's, or the language's own, which every team
 * of it honours; one in every language belongs to no team. Those with no team have "teamId"
 * written null rather than left to whichever team the write ran as. They are Classic's: no row
 * says which game it means, so a Retail team's ignores are always its own.
 */
import type { PoolClient } from "pg";

import { recordActivity } from "../activity/store";
import { ALL_TEAMS, queryIn, withTeam } from "../db";
import { baseLineId } from "../contributions/naming";
import { DEFAULT_GAME } from "../game";
import { BASE_LANG, type Lang } from "../lang";
import { gameOf, ownerOrAll, teamOf, type TeamId } from "../teams/store";

export type LineIgnore = {
  lineId: string;
  /** Null when the line is ignored in every language; otherwise the one it is ignored in. */
  lang: string | null;
  reason: string;
  createdAt: string;
  createdBy: string | null;
};

type IgnoreRow = {
  lineId: string;
  lang: string | null;
  reason: string;
  createdAt: Date;
  createdBy: string | null;
};

function toIgnore(row: IgnoreRow): LineIgnore {
  return {
    lineId: row.lineId,
    lang: row.lang,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

async function stamp(reader: TeamId | typeof ALL_TEAMS): Promise<string> {
  const rows = await queryIn<{ stamp: string | null }>(
    reader,
    `select count(*)::text || ':' || coalesce(max("createdAt")::text, '-') as stamp
       from "line_ignore"`,
  );
  // The count is load-bearing for the same reason it is in overrides.ts: un-ignoring a line
  // leaves max(createdAt) where it was, so a timestamp alone would keep hiding it.
  return rows[0]?.stamp ?? "-";
}

const cacheKey = Symbol.for("spoken.line-ignores.by-lang");
/** Each language's own stamp: what it counts is what its team can see. */
type CacheHolder = {
  [cacheKey]?: Map<string, { stamp: string; map: Map<string, LineIgnore> }>;
};

/**
 * Every line ignored in a language, by lineId: those ignored everywhere and those ignored in
 * this language alone. Where a line is both, the everywhere row is the one returned -- it is
 * the broader decision, and the one a language's own cannot undo.
 */
export async function readIgnores(lang: Lang = BASE_LANG): Promise<Map<string, LineIgnore>> {
  const holder = globalThis as CacheHolder;
  const memo = (holder[cacheKey] ??= new Map());
  // A language nobody owns has no ignores of its own, and reads across every team so that the
  // every-language ignores still hide its lines.
  const reader = await ownerOrAll(lang);
  const game = await gameOf(lang);
  const current = await stamp(reader);
  const slot = `${reader}:${lang}`;
  const hit = memo.get(slot);
  if (hit?.stamp === current) return hit.map;

  const rows = await queryIn<IgnoreRow>(
    reader,
    `select "lineId", "lang", "reason", "createdAt", "createdBy" from "line_ignore"
      where ("lang" is null or "lang" = $1) and ("teamId" is not null or $2)
      order by "lang" nulls last`,
    [lang, game === DEFAULT_GAME],
  );
  const map = new Map(rows.map((r) => [r.lineId, toIgnore(r)]));
  memo.set(slot, { stamp: current, map });
  return map;
}

export async function writeIgnore(
  lineId: string,
  reason: string,
  // Nullable to match the column, which is SET NULL: who decided outlives the account.
  userId: string | null,
  {
    lang = null,
    client,
    wholeLanguage = false,
  }: {
    // Null ignores the line in every language, which is what every ignore used to mean.
    lang?: Lang | null;
    // A caller's transaction, acting as ALL_TEAMS for an ignore with no team, which then forgets
    // the memo itself once it commits.
    client?: PoolClient;
    // The language's ignore rather than the acting team's: every team of the language honours it.
    wholeLanguage?: boolean;
  } = {},
): Promise<LineIgnore> {
  const trimmed = reason.trim();
  if (!trimmed) throw new Error("an ignore needs a reason: a decision nobody can revisit is a bug");
  // Ignoring one voice of a line ignores the line, as the pack build reads it.
  lineId = baseLineId(lineId);
  // Named, not defaulted, so a caller's transaction (a contribution's reject) files it right.
  const team = lang === null || wholeLanguage ? null : await teamOf(lang);

  // An ignore with no team has a key of its own: nulls never conflict in the team's key.
  const target = team === null
    ? `("lineId", (coalesce("lang", ''))) where "teamId" is null`
    : `("teamId", "lineId", (coalesce("lang", '')))`;
  const write = async (on: Pick<PoolClient, "query">) =>
    (await on.query<IgnoreRow>(
      `insert into "line_ignore" ("lineId", "lang", "reason", "createdBy", "teamId")
       values ($1, $4, $2, $3, $5)
       on conflict ${target} do update
          set "reason" = excluded."reason",
              "createdAt" = now(),
              "createdBy" = excluded."createdBy"
       returning "lineId", "lang", "reason", "createdAt", "createdBy"`,
      [lineId, trimmed, userId, lang, team],
    )).rows;
  const rows = client ? await write(client) : await withTeam(team ?? ALL_TEAMS, write);
  if (!client) forgetIgnores();
  // A null lang is an ignore in every language, and so a row every language's log shows.
  await recordActivity({
    kind: "ignore.set",
    lang,
    actorId: userId,
    source: "quests",
    subject: lineId,
    lineId,
    detail: { reason: trimmed },
  }, client);
  return toIgnore(rows[0]);
}

/**
 * Lifts the acting team's ignore and the language's own, which whoever may ignore in the language
 * may lift. `by` is who lifted it, for the activity log: the delete leaves nothing else behind.
 */
export async function clearIgnore(
  lineId: string,
  lang: Lang | null,
  by: string | null,
): Promise<boolean> {
  lineId = baseLineId(lineId);
  const team = lang === null ? null : await teamOf(lang);
  const shared = lang === null || (await gameOf(lang)) === DEFAULT_GAME;
  // As ALL_TEAMS, since only it may delete a row with no team; the team is named instead.
  const { rowCount } = await withTeam(ALL_TEAMS, (client) =>
    client.query(
      `delete from "line_ignore"
        where "lineId" = $1 and "lang" is not distinct from $2 and ("teamId" is null and $4 or "teamId" = $3)`,
      [lineId, lang, team, shared],
    ),
  );
  forgetIgnores();
  const removed = (rowCount ?? 0) > 0;
  if (removed) {
    await recordActivity({
      kind: "ignore.cleared",
      lang,
      actorId: by,
      source: "quests",
      subject: lineId,
      lineId,
      detail: {},
    });
  }
  return removed;
}

/**
 * Forget the memo after a write in this worker. Same race overrides.ts guards: `createdAt`
 * is `now()`, and a read inside the same transaction timestamp would see an unchanged stamp.
 */
export function forgetIgnores(): void {
  delete (globalThis as CacheHolder)[cacheKey];
}
