/**
 * language_grant holds `text`, stored as `edit` because a rollback's release reads that value
 * there. Each game has its own, since its text has its own maintainers: a person's `text` in a
 * language is the one of the game they read the language in (gameOf). team_member holds every other capability, the team's `edit` included.
 *
 * Read once per render (the grants are cached on the user id), because a page asks "may
 * this person do that here" more than once and the answer does not change inside it.
 */
import "server-only";

import type { ClientBase } from "pg";
import { cache } from "react";

import { recordActivities, recordActivity } from "@/lib/activity/store";
import { ALL_TEAMS, db, query, withTeam } from "@/lib/db";
import { DEFAULT_GAME, GAMES, type Game } from "@/lib/game";
import { requestTeams, teamIn } from "@/lib/teams/acting";
import { deleteMember, insertMembers } from "@/lib/teams/members";
import { gameOf, gameOfTeam, ownerOrAll, sharedLangs, teamOf, type TeamId } from "@/lib/teams/store";
import { isLang, langName, type Lang } from "@/lib/lang";
import { textByTeam } from "@/lib/languages/store";
import { tableOf } from "@/lib/tables";
import { canGrant, isCapability, type Capability, type Grant, type TeamKind, type Viewer } from "@/lib/permissions";

/** Every game's text grants, as `select "userId", "lang", "grantedAt", "game"`. */
const TEXT_GRANTS = GAMES.map(
  (game) => `select "userId", "lang", "grantedAt", '${game}' as "game" from ${tableOf(game, "language_grant")}`,
).join(" union all ");

/** `rows` without the text grants of a game other than the one their language is read in. */
async function inGame<R extends { lang: string; game: Game | null }>(rows: R[]): Promise<R[]> {
  const langs = [...new Set(rows.flatMap((row) => (row.game ? [row.lang] : [])))];
  const games = new Map(await Promise.all(langs.map(async (lang) => [lang, await gameOf(lang as Lang)] as const)));
  return rows.filter((row) => row.game === null || row.game === games.get(row.lang));
}

/**
 * A team being deleted is left out: its members may do nothing in it while its packs come off
 * the channel. On the caller's client when given. With `teams`, a team's grant counts only in the
 * one named there for its language.
 */
export async function grantsOf(
  userId: string,
  client?: Pick<ClientBase, "query">,
  teams?: ReadonlyMap<string, TeamId>,
): Promise<Grant[]> {
  const { rows } = await (client ?? db()).query<{ lang: string; capability: string; kind: TeamKind | null; game: Game | null; teamId: TeamId | null }>(
    `select "lang", 'text' as "capability", null as "kind", "game", null::uuid as "teamId" from (${TEXT_GRANTS}) x where "userId" = $1
     union all
     select m."lang", m."capability", t."kind", null, m."teamId" from "team_member" m join "team" t on t."id" = m."teamId"
      where m."userId" = $1 and t."deletingAt" is null
     order by "lang", "capability"`,
    [userId],
  );
  const held = teams ? rows.filter((row) => row.teamId === null || row.teamId === teams.get(row.lang)) : rows;
  return (await inGame(held)).flatMap(({ lang, capability, kind }) =>
    isCapability(capability) ? [kind ? { lang, capability, teamKind: kind } : { lang, capability }] : [],
  );
}

/** `userId`'s grants in `lang` that `team` holds, with `text`, which is in no team. */
export async function grantsInTeam(userId: string, lang: Lang, team: TeamId | null): Promise<Grant[]> {
  const game = team ? await gameOfTeam(team) : DEFAULT_GAME;
  const rows = await query<{ capability: string; kind: TeamKind | null }>(
    `select 'text' as "capability", null as "kind" from ${tableOf(game, "language_grant")} where "userId" = $1 and "lang" = $2
     union all
     select m."capability", t."kind" from "team_member" m join "team" t on t."id" = m."teamId"
      where m."userId" = $1 and m."lang" = $2 and m."teamId" = $3 and t."deletingAt" is null`,
    [userId, lang, team],
  );
  return rows.flatMap(({ capability, kind }) =>
    isCapability(capability) ? [kind ? { lang, capability, teamKind: kind } : { lang, capability }] : [],
  );
}

/** Keyed on the user id, a string, which is what lets React's cache find it again. */
const cachedGrants = cache(async (userId: string): Promise<Grant[]> => {
  // The teams first: a grant left between the two reads would otherwise pass for a team the
  // request no longer works in.
  const teams = await requestTeams(userId);
  return grantsOf(userId, undefined, teams);
});

/** Who a session belongs to, with their grants. Null for nobody signed in. */
export async function viewerOf(
  session: { user: { id: string; role?: string | null } } | null,
): Promise<Viewer | null> {
  if (!session) return null;
  return { role: session.user.role, grants: await cachedGrants(session.user.id) };
}

/**
 * Somebody by id, as `viewerOf` sees a session: null for no such user and for one with a live
 * ban, who may not hand anything out (the test `findLiveToken` applies to a token's owner).
 */
export async function viewerById(userId: string): Promise<Viewer | null> {
  const rows = await query<{ role: string | null }>(
    `select "role" from "user"
      where "id" = $1 and not (coalesce("banned", false) and ("banExpires" is null or "banExpires" > now()))`,
    [userId],
  );
  return rows[0] ? viewerOf({ user: { id: userId, role: rows[0].role } }) : null;
}

export type GrantRow = {
  userId: string;
  email: string;
  name: string | null;
  lang: string;
  capability: Capability;
  grantedAt: string;
  /** The team the grant is in; null for `text`, which is the language's, not a team's. */
  teamSlug: string | null;
  /** The game a `text` grant is of; null for a team's. */
  game: Game | null;
};

const GRANTS = `(
  select "userId", "lang", 'text' as "capability", "grantedAt", null::uuid as "teamId", "game" from (${TEXT_GRANTS}) x
  union all
  select "userId", "lang", "capability", "grantedAt", "teamId", null from "team_member"
)`;

/**
 * Who holds a grant in `lang`. In a language with several teams, the acting team's members and
 * the `text` holders, who belong to no team; else everyone.
 */
export async function viewersIn(lang: Lang): Promise<Map<string, Viewer>> {
  const shared = (await sharedLangs()).has(lang);
  const team = shared ? await ownerOrAll(lang) : ALL_TEAMS;
  const rows = await query<{ userId: string; role: string | null; capability: Capability }>(
    `select g."userId", u."role", g."capability"
       from ${GRANTS} g join "user" u on u."id" = g."userId"
      where g."lang" = $1 and ($2 = '*' or g."teamId" is null or g."teamId"::text = $2)
        and (g."game" is null or g."game" = $3)`,
    [lang, team, await gameOf(lang)],
  );
  const viewers = new Map<string, Viewer>();
  for (const { userId, role, capability } of rows) {
    const grants = viewers.get(userId)?.grants ?? [];
    viewers.set(userId, { role, grants: [...grants, { lang, capability }] });
  }
  return viewers;
}

/** Every grant in the given languages, or in all of them, with who holds it. */
export async function listGrants(langs?: string[]): Promise<GrantRow[]> {
  return selectGrants(`($1::text[] is null or g."lang" = any($1::text[]))`, [langs ?? null]);
}

/** The team rows of each language in `teams` that are its team's, and the `text` rows of `textLangs`. */
export async function listTeamGrants(
  teams: ReadonlyMap<string, TeamId>,
  textLangs: readonly string[],
): Promise<GrantRow[]> {
  const games = await Promise.all(
    textLangs.map((lang) => {
      const team = teams.get(lang);
      return team ? gameOfTeam(team) : gameOf(lang as Lang);
    }),
  );
  return selectGrants(
    `(g."teamId" is null and (g."lang", g."game") in (select * from unnest($1::text[], $4::text[])))
     or (g."lang", g."teamId") in (select * from unnest($2::text[], $3::uuid[]))`,
    [textLangs, [...teams.keys()], [...teams.values()], games],
  );
}

async function selectGrants(where: string, params: unknown[]): Promise<GrantRow[]> {
  const rows = await query<Omit<GrantRow, "grantedAt"> & { grantedAt: Date }>(
    `select g."userId", u."email", u."name", g."lang", g."capability", g."grantedAt", t."slug" as "teamSlug", g."game"
       from ${GRANTS} g join "user" u on u."id" = g."userId"
       left join "team" t on t."id" = g."teamId"
      where ${where}
      order by g."lang", u."email", g."capability", g."game"`,
    params,
  );
  return rows.map((row) => ({ ...row, grantedAt: row.grantedAt.toISOString() }));
}

/** The refusal of another team in `lang`: "`already` on <language> in `team`; one person ...". */
export function oneTeamPerLanguage(already: string, lang: string, team: string): string {
  return `${already} on ${langName(lang)} in ${team}; one person works in one team per language.`;
}

/** Granting somebody a team capability in a language they already work on in another team. */
export class OtherTeamError extends Error {
  constructor(readonly lang: Lang) {
    super(oneTeamPerLanguage("That person already works", lang, "another team"));
    this.name = "OtherTeamError";
  }
}

/** Postgres' exclusion_violation, which team_member raises at commit for a person's other team in one language. */
export function isOtherTeam(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23P01";
}

/**
 * Several capabilities in one language at once, all or none. Recorded in the activity log
 * only for the rows that are new: granting what somebody already holds changes nothing, and
 * the log would otherwise say it was handed out twice.
 *
 * Team capabilities go to `options.team`, else the team the granter works on the language in,
 * else the language's one team. Somebody who works on it in another team is refused with
 * OtherTeamError. `text` is given for each of `options.textGames`, else for that team's game. `options.within`
 * runs first on the same transaction.
 */
export async function addGrants(
  userId: string,
  lang: string,
  capabilities: readonly Capability[],
  grantedBy: string,
  options: { team?: TeamId; textGames?: readonly Game[]; within?: (client: ClientBase) => Promise<void> } = {},
): Promise<void> {
  if (!isLang(lang)) throw new Error(`${lang} is not a language this site knows`);
  const members = capabilities.filter((capability) => capability !== "text");
  // A language with one team has only teamOf's to grant into, and the commit's 23P01 still
  // backstops a membership elsewhere.
  const teams = members.length > 0 && (await sharedLangs()).has(lang);
  const team = members.length
    ? (options.team ?? (teams ? await teamIn(grantedBy, lang) : null) ?? (await teamOf(lang)))
    : await ownerOrAll(lang);
  const landing = options.team ?? (team === ALL_TEAMS ? null : team);
  const textGames = options.textGames ?? [landing ? await gameOfTeam(landing) : DEFAULT_GAME];
  try {
    await withTeam(team, async (client) => {
      // First, so that a throw from it grants nothing.
      await options.within?.(client);
      if (teams) {
        const theirs = await teamIn(userId, lang, client);
        if (theirs && theirs !== team) throw new OtherTeamError(lang);
      }
      const added: Capability[] = [];
      if (members.length < capabilities.length) {
        for (const game of textGames) added.push(...(await grantOn(client, game, team, userId, lang, ["text"], grantedBy)));
      }
      if (members.length) added.push(...(await insertMembers(client, team, userId, lang, members, grantedBy)));
      await recordActivities(
        added.map((capability) => ({
          kind: "grant.added",
          lang,
          subject: userId,
          actorId: grantedBy,
          detail: { capability },
          team: team === ALL_TEAMS ? undefined : team,
        })),
        client,
      );
    });
  } catch (error) {
    if (isOtherTeam(error)) throw new OtherTeamError(lang);
    throw error;
  }
}

/**
 * The first of `capabilities` that `viewer` may not grant in `lang`, or null when they may grant
 * them all. `textGame` is the one `text` would be of, the reader's unless given. `teamGame` is the
 * team's: were it to stand for `textGame`, a Retail team's admin could appoint Classic's text maintainers.
 */
export async function refusedGrant(
  viewer: Viewer | null,
  capabilities: readonly Capability[],
  lang: Lang,
  { teamKind, teamGame, textGame }: { teamKind?: TeamKind; teamGame?: Game; textGame?: Game } = {},
): Promise<Capability | null> {
  // canGrant reads whose text it is only for `text`.
  const byTeam = capabilities.includes("text") && (await textByTeam(lang, textGame));
  return capabilities.find((capability) => !canGrant(viewer, capability, lang, byTeam, teamKind, teamGame)) ?? null;
}

/**
 * The capabilities among `capabilities` that `userId` did not hold yet, granted on the caller's
 * client; members go to `team`, and `text` is `game`'s. Checks nothing and logs nothing: a language created in the same
 * transaction is not in the registry yet.
 */
export async function grantOn(
  client: ClientBase,
  game: Game,
  team: TeamId,
  userId: string,
  lang: string,
  capabilities: readonly Capability[],
  grantedBy: string,
): Promise<Capability[]> {
  const members = capabilities.filter((capability) => capability !== "text");
  const added: Capability[] = [];
  if (members.length < capabilities.length) {
    const { rowCount } = await client.query(
      `insert into ${tableOf(game, "language_grant")} ("userId", "lang", "capability", "grantedBy")
       values ($1, $2, 'edit', $3)
       on conflict ("userId", "lang", "capability") do nothing`,
      [userId, lang, grantedBy],
    );
    if (rowCount) added.push("text");
  }
  if (members.length) added.push(...(await insertMembers(client, team, userId, lang, members, grantedBy)));
  return added;
}

/**
 * `removedBy` is for the activity log, which is the only trace a removal leaves: the row
 * itself is gone. Nothing is recorded when there was no such grant to remove.
 */
export async function removeGrant(
  userId: string,
  lang: Lang,
  capability: Capability,
  removedBy: string,
  team?: TeamId,
  textGame?: Game,
): Promise<void> {
  const removed = await deleteGrant(userId, lang, capability, team, textGame);
  if (!removed) return;
  await recordActivity({
    kind: "grant.removed",
    lang,
    subject: userId,
    actorId: removedBy,
    detail: { capability },
    team: removed.team,
  });
}

/**
 * With `team`, a team capability is removed only from that team. `text` is removed from
 * `textGame`, else from the reader's game. Null when there was nothing to
 * remove; else the team the removed row was in, none for `text`.
 */
async function deleteGrant(
  userId: string,
  lang: Lang,
  capability: Capability,
  team?: TeamId,
  textGame?: Game,
): Promise<{ team?: TeamId } | null> {
  if (capability === "text") {
    const game = textGame ?? (await gameOf(lang));
    const rows = await query(
      `delete from ${tableOf(game, "language_grant")} where "userId" = $1 and "lang" = $2 returning 1`,
      [userId, lang],
    );
    return rows.length > 0 ? {} : null;
  }
  const removedFrom = await deleteMember(userId, lang, capability, team);
  return removedFrom ? { team: removedFrom } : null;
}

/** Somebody to grant to, found by email: a language admin cannot list the users. */
export async function userByEmail(email: string): Promise<{ id: string; email: string } | null> {
  const rows = await query<{ id: string; email: string }>(
    `select "id", "email" from "user" where lower("email") = lower($1)`,
    [email.trim()],
  );
  return rows[0] ?? null;
}
