/**
 * The roster from migration 0071's tables, kept per process and checked against ROSTER_STAMP on
 * every read (once per server render), as lib/stamp.ts's memos are: an admin's edit on one pm2 worker is seen by the other
 * on its next read, and an unchanged roster stays the same instance, so whatever is keyed on it
 * (slots.ts) keeps.
 *
 * Races, genders and flavors are every team's; the voices and the assignments are a team's own,
 * read as the language's owner, or English's for a language nobody owns.
 */
import type { PoolClient } from "pg";
import { cache } from "react";

import { queryIn, TEAM_ROWS, withTeam } from "@/lib/db";
import { DEFAULT_GAME, type Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { baseTeam, oldestEnglishTeam, teamOrEnglish, type TeamId } from "@/lib/teams/store";

import { Roster, type Gender, type RosterData } from "./roster";

/**
 * Everything a roster is made of, in one cheap value: its few dozen assignments hashed whole,
 * and the counts of the rows they can name. Also part of the catalogue's stamp, which the roster
 * voices.
 */
export const ROSTER_STAMP = `(select md5(coalesce(string_agg(k, ',' order by k), ''))
     from (select a."race" || ':' || coalesce(a."gender", '') || ':' || coalesce(a."flavor", '') ||
                  ':' || a."voice" as k
             from "voice_assignment" a where a.${TEAM_ROWS}) assignments) || ':' ||
  (select count(*) from "race") || ':' || (select count(*) from "gender") || ':' ||
  (select count(*) from "flavor") || ':' || (select count(*) from "voice" v where v.${TEAM_ROWS})`;

const cacheKey = Symbol.for("spoken.roster.by-team");
type Holder = { [cacheKey]?: Map<TeamId, { stamp: string; roster: Promise<Roster> }> };
const holder = globalThis as Holder;

/** One client, in turn: a pooled read per table would each pay withTeam's own round trips. */
async function rosterData(client: PoolClient): Promise<RosterData> {
  const races = await client.query<{ key: string }>(`select "key" from "race" order by "key"`);
  const genders = await client.query<{ race: string; gender: Gender }>(
    `select "race", "gender" from "gender" order by 1, 2`,
  );
  const flavors = await client.query<RosterData["flavors"][number]>(
    `select "race", "gender", "flavor" from "flavor" order by 1, 2, 3`,
  );
  const voices = await client.query<RosterData["voices"][number]>(
    `select "name", "race", "gender" from "voice" where ${TEAM_ROWS} order by 1`,
  );
  const assignments = await client.query<RosterData["assignments"][number]>(
    `select "race", "gender", "flavor", "voice" from "voice_assignment" where ${TEAM_ROWS} order by 1, 2, 3`,
  );
  return {
    races: races.rows.map(({ key }) => ({
      key,
      genders: genders.rows.filter((g) => g.race === key).map((g) => g.gender),
    })),
    flavors: flavors.rows,
    voices: voices.rows,
    assignments: assignments.rows,
  };
}

/** The roster `lang` is voiced with, as the acting team. */
export async function loadRoster(lang: Lang): Promise<Roster> {
  return rosterOf(await teamOrEnglish(lang));
}

/**
 * English's first team's roster, for answers every language shares (the npc table): whichever
 * English team the caller acts in, they get the same one. It is Classic's, with no voice for
 * Retail's own races.
 */
export async function loadBaseRoster(): Promise<Roster> {
  return rosterOf(await baseTeam());
}

/**
 * The rosters that name the voice of a speaker every team of `game` shares, first match wins.
 * Line ids are minted from that voice, so it must not depend on who accepts: Retail's is its
 * oldest English team's, and the acting team's only for a type that team has no voice for.
 */
export async function loadSpeakerRosters(game: Game, lang: Lang): Promise<Roster[]> {
  if (game === DEFAULT_GAME) return [await loadBaseRoster()];
  const [oldest, acting] = await Promise.all([oldestEnglishTeam(game), teamOrEnglish(lang)]);
  const first = await rosterOf(oldest ?? acting);
  // In turn, since each read takes a connection and an accept already holds one.
  return oldest && oldest !== acting ? [first, await rosterOf(acting)] : [first];
}

/**
 * Cached per render because each check is a transaction of four round trips. Keyed by team, not
 * language: one render can read another team's roster (asTeam) beside the acting one's.
 */
export const rosterOf = cache(async (team: TeamId): Promise<Roster> => {
  const [{ stamp }] = await queryIn<{ stamp: string }>(team, `select ${ROSTER_STAMP} as "stamp"`);
  const memo = (holder[cacheKey] ??= new Map());
  const hit = memo.get(team);
  if (hit?.stamp === stamp) return hit.roster;
  const roster = withTeam(team, rosterData).then((data) => new Roster(data));
  memo.set(team, { stamp, roster });
  // A failed read is not the answer until the tables next move.
  roster.catch(() => {
    if (memo.get(team)?.roster === roster) memo.delete(team);
  });
  return roster;
});
