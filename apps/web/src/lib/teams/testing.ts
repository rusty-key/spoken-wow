/**
 * For tests: a language moved onto a team of its own, and back. On a test database every
 * language shares the english team, so only a moved language makes "the job's team" observable.
 */
import { randomInt, randomUUID } from "node:crypto";

import { Pool, type QueryResult, type QueryResultRow } from "pg";
import { afterAll } from "vitest";

import { db } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { forgetLanguages, loadLanguages } from "@/lib/languages/catalogue";

import { GAMES, type Game } from "@/lib/game";
import { tableOf } from "@/lib/tables";

import { DELETED_FROM } from "./delete";
import { forgetTeams, type TeamId } from "./store";

let fixtures: Pool | undefined;

/**
 * A pool of its own whose sessions act as ALL_TEAMS from the start, as the same role as db():
 * a fixture's statement is one round trip, where withTeam's transaction is four.
 */
function fixturePool(): Pool {
  const role = process.env.DATABASE_ROLE ? `-c role=${process.env.DATABASE_ROLE} ` : "";
  fixtures ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: `${role}-c spoken.team=*` });
  return fixtures;
}

// Registered by the first import, so it runs after the test file's own teardown, which may
// still clean up through asSystem.
afterAll(async () => {
  const pool = fixtures;
  fixtures = undefined;
  await pool?.end();
});

/**
 * For fixtures: as ALL_TEAMS, one statement at a time.
 *
 * The suite acts as the app role, so a test's own seeding, inspection and cleanup of per-team
 * rows would meet row-level security; the code under test is still bound by it.
 */
export const asSystem = {
  // `any` by default, as pg's own query is, so a fixture moved here keeps its untyped reads.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query<R extends QueryResultRow = any>(text: string, params?: unknown[]): Promise<QueryResult<R>> {
    return fixturePool().query<R>(text, params);
  },
};

/** One statement's rows, as ALL_TEAMS: query() of lib/db.ts for fixtures. */
export async function systemRows<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<R[]> {
  return (await asSystem.query<R>(text, params)).rows;
}

/** Tables a test may leave rows in under the borrowed team, deleted before the team is. */
const STAMPED = [
  // A team's own buckets, and which objects they hold, before the team itself.
  "storage_move", "archive_object", "storage_backend", "developer_character", "pack_icon", "pack_donation",
  "regeneration_pause", "regeneration_batch", "take_ack", "take", "recording", "activity", "report", "line_ignore",
  "voice_assignment", "voice", "generation_setting", "queue_dismissal",
  "text_override",
];

/**
 * What every team has a copy of, copied from the english team as migration 0089 copied it to
 * every team: the roster, the base generation settings and the dismissal mark.
 */
const COPIED = [
  `insert into "voice" ("teamId", "name", "race", "gender")
   select $1, "name", "race", "gender" from "voice" where "teamId" = $2`,
  `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice")
   select $1, "race", "gender", "flavor", "voice" from "voice_assignment" where "teamId" = $2`,
  `insert into "generation_setting" ("teamId", "modelId", "voiceSettings", "raceTags", "updatedBy")
   select $1, "modelId", "voiceSettings", "raceTags", "updatedBy"
     from "generation_setting" where "teamId" = $2`,
  `insert into "queue_dismissal" ("teamId", "throughJobId", "dismissedBy")
   select $1, "throughJobId", "dismissedBy" from "queue_dismissal" where "teamId" = $2`,
];

/** For tests: a language without its plain team, as one not yet switched on has, and back. */
export async function unowned(lang: Lang): Promise<{ restore: () => Promise<void> }> {
  const { rows: was } = await db().query<{ teamId: TeamId }>(
    `delete from "team_language" where "lang" = $1 and "packName" = 'plain' returning "teamId"`,
    [lang],
  );
  forgetTeams();
  return {
    async restore() {
      if (was[0]) {
        await db().query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'plain')`, [
          was[0].teamId,
          lang,
        ]);
      }
      forgetTeams();
    },
  };
}

/** A site owner's move, so the team is official. */
export async function ownTeam(lang: Lang): Promise<{ team: TeamId; restore: () => Promise<void> }> {
  const slug = `test-${lang.toLowerCase()}-${Math.random().toString(36).slice(2, 8)}`;
  const { rows } = await db().query<{ id: TeamId }>(
    `insert into "team" ("slug", "name", "official") values ($1, $1, true) returning "id"`,
    [slug],
  );
  const team = rows[0].id;
  const previous = await unowned(lang);
  await db().query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'plain')`, [team, lang]);
  const { rows: english } = await db().query<{ id: TeamId }>(`select "id" from "team" where "slug" = 'english'`);
  for (const sql of COPIED) await asSystem.query(sql, [team, english[0].id]);
  forgetTeams();

  return {
    team,
    async restore() {
      for (const table of STAMPED) {
        await asSystem.query(`delete from "${table}" where "teamId" = $1`, [team]);
      }
      await db().query(`delete from "team_language" where "teamId" = $1`, [team]);
      await previous.restore();
      await db().query(`delete from "team" where "id" = $1`, [team]);
      forgetTeams();
    },
  };
}

export async function testUser(prefix = "test-user"): Promise<{ id: string; cleanup: () => Promise<void> }> {
  const id = `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, $1, $2, false)`,
    [id, `${id}@example.invalid`],
  );
  return {
    id,
    async cleanup() {
      await asSystem.query(`delete from "user" where "id" = $1`, [id]);
    },
  };
}

/** A running job, which no move gets past. */
export async function runningJob(lang: Lang, team: TeamId): Promise<{ cleanup: () => Promise<void> }> {
  const tag = Math.random().toString(36).slice(2, 10);
  const [batch] = await systemRows<{ id: string }>(
    `insert into "regeneration_batch" ("label", "lang", "teamId") values ($1, $2, $3) returning "id"`,
    [`running-${tag}`, lang, team],
  );
  await asSystem.query(
    `insert into "regeneration_job" ("batchId", "lineId", "file", "npcName", "preview", "characters", "state", "lang", "teamId")
     values ($1, $2, 'busy.mp3', '', '', 1, 'running', $3, $4)`,
    [batch.id, `g:${tag}`, lang, team],
  );
  return {
    async cleanup() {
      await asSystem.query(`delete from "regeneration_job" where "batchId" = $1`, [batch.id]);
      await asSystem.query(`delete from "regeneration_batch" where "id" = $1`, [batch.id]);
    },
  };
}

/** The team with every row under it, as a deletion takes them, and its reports. */
export async function dropTeam(team: TeamId): Promise<void> {
  for (const table of [...DELETED_FROM, `"report"`]) await asSystem.query(`delete from ${table} where "teamId" = $1`, [team]);
  await asSystem.query(`delete from "team" where "id" = $1`, [team]);
  // A language it shared is one team's again: the memo would still have the caller in no team there.
  forgetTeams();
}

const CAPITALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** `xq` and two random capitals: a code no real language has. */
export function randomLang(): Lang {
  return `xq${CAPITALS[randomInt(26)]}${CAPITALS[randomInt(26)]}` as Lang;
}

/**
 * A language row of a code no language has yet, so dropLang never deletes a row the test did not
 * make; the language catalogue is reloaded with it.
 */
export async function uniqueLang({ textByTeam = false } = {}): Promise<Lang> {
  for (;;) {
    const code = randomLang();
    const made = await asSystem.query(
      `insert into "language" ("code", "name", "native", "bcp47", "provider", "client", "enabled", "textByTeam")
       values ($1, 'Xq', 'Xq', 'xq-XQ', 'xq', false, false, $2) on conflict do nothing`,
      [code, textByTeam],
    );
    if (made.rowCount) {
      forgetLanguages();
      await loadLanguages();
      return code;
    }
  }
}

/** uniqueLang's row, with the activity and grants left in it; its teams are dropped first. */
export async function dropLang(lang: Lang): Promise<void> {
  await asSystem.query(`delete from "activity" where "lang" = $1`, [lang]);
  for (const game of GAMES) await asSystem.query(`delete from ${tableOf(game, "language_grant")} where "lang" = $1`, [lang]);
  await asSystem.query(`delete from "language" where "code" = $1`, [lang]);
  forgetLanguages();
}

/**
 * A new team working on `lang`; dropTeam removes it. `plain`: its packs are `_<lang>`, as the
 * privileged team had them before migration 0123.
 */
export async function newTeamIn(lang: string, plain: boolean, name = "test", kind: "ai" | "va" = "ai"): Promise<TeamId> {
  // Inserted with its kind, since a team's kind is frozen once it exists.
  const slug = `${name}-${randomUUID().slice(0, 8)}`;
  const [row] = await systemRows<{ id: TeamId }>(
    `insert into "team" ("slug", "name", "kind") values ($1, $1, $2) returning "id"`,
    [slug, kind],
  );
  await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, $3)`, [
    row.id, lang, plain ? "plain" : "slug",
  ]);
  forgetTeams();
  return row.id;
}

/** Moves a team that has made nothing yet to `game`; newTeamIn's is Classic's. */
export async function setTeamGame(team: TeamId, game: Game): Promise<void> {
  await asSystem.query(`update "team" set "game" = $2 where "id" = $1`, [team, game]);
  forgetTeams();
}

/** The team with plain packs in `lang`. */
export async function plainTeam(lang: string): Promise<TeamId> {
  const [row] = await systemRows<{ team: TeamId }>(`select team_of_lang($1) as "team"`, [lang]);
  return row.team;
}

/** A run of `team`'s as its job left it, made and finished at `at`, an SQL time. */
export async function releaseRun(
  team: TeamId,
  { kind = "release", lang = "deDE", section = "quests", state = "done", at = "now()" } = {},
): Promise<void> {
  await asSystem.query(
    `insert into "release_run" ("kind", "teamId", "section", "lang", "state", "version", "createdAt", "finishedAt")
     values ($1, $2, $3, $4, $5, '1.0.1', ${at}, ${at})`,
    [kind, team, section, lang, state],
  );
}

/** A person's capability in a team's language. */
export async function addMember(team: TeamId, userId: string, lang: string, capability: string): Promise<void> {
  await asSystem.query(`insert into "team_member" ("teamId", "userId", "lang", "capability") values ($1, $2, $3, $4)`, [
    team, userId, lang, capability,
  ]);
}
