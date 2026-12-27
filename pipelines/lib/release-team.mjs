// The team whose live clips a build reads. A release names it in SPOKEN_RELEASE_TEAM
// (scripts/manager/release.mjs), so a team's pack is built from its own takes and never from
// another's; a build outside a release reads the team with the language's plain packs, and a
// language with none reads no team. Each builder's query is a string handed to psql or pg, so the
// id is inlined: checked here to be a uuid, so the text inlined is never anything else.
import { execFileSync } from "node:child_process";

import { encodingKeySql } from "../../scripts/lib/encodings.mjs";
import { DEFAULT_GAME, isGame } from "./games.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The release's team id, null outside a release; throws on anything but a uuid. */
export function releaseTeamId(env = process.env) {
  const team = env.SPOKEN_RELEASE_TEAM;
  if (!team) return null;
  if (!UUID.test(team)) throw new Error(`SPOKEN_RELEASE_TEAM=${team} is not a team id`);
  return team.toLowerCase();
}

/** SQL for the team whose packs in `langExpr` carry no slug: null when no team's do. */
export function plainTeamSql(langExpr) {
  return `team_of_lang(${langExpr})`;
}

/** SQL for the team whose takes a build of `langExpr`'s pack reads. */
export function releaseTeamSql(langExpr, env = process.env) {
  const team = releaseTeamId(env);
  return team ? `'${team}'::uuid` : plainTeamSql(langExpr);
}

/**
 * The game whose text a build reads: its release's team's, and Classic outside a release. `query`
 * is pg's, or anything that takes SQL and gives back `{ rows }`.
 */
export async function releaseGame(query, env = process.env) {
  const team = releaseTeamId(env);
  if (!team) return DEFAULT_GAME;
  const { rows } = await query(`select "game" from "team" where "id" = '${team}'`);
  if (!isGame(rows[0]?.game)) throw new Error(`no team ${team} in this database`);
  return rows[0].game;
}

/**
 * SQL for the clips a build of `langExpr`'s pack of `sourceExpr` reads, one row per file
 * (live_clip, migration 0157): its team's current takes, or a voice actor team's live recordings.
 */
export function releaseClipsSql(sourceExpr, langExpr, env = process.env) {
  return `live_clip(${sourceExpr}, ${langExpr}, ${releaseTeamSql(langExpr, env)})`;
}

/**
 * SQL to join after live_clip's rows `clip` of `team`'s: "enc"."key" is what the clip is encoded as
 * (encodings.mjs encodingKeySql), a recording always in the plain `profile`. Every argument is SQL.
 */
export function clipKeySql({ clip, source, lang, team, profile }) {
  return `left join "take" keyed on not ${clip}."recorded" and keyed."teamId" = ${team} and keyed."source" = ${source}
            and keyed."lang" = ${lang} and keyed."file" = ${clip}."file" and keyed."isCurrent"
          cross join lateral (select ${encodingKeySql(profile, "keyed")} as "key") enc`;
}

/**
 * The team a script run by hand reads in `lang`, with its pack name there: the one `slug` names
 * (its --team), else the one with plain packs. Throws rather than read nothing when there is none.
 */
export function scriptTeam(database, lang, slug = null) {
  const row = execFileSync("psql", [database, "-tAX", "-v", "ON_ERROR_STOP=1", "-v", `lang=${lang}`, "-v", `slug=${slug ?? ""}`, "-f", "-"], {
    input: `select tl."teamId", tl."packName" from "team_language" tl join "team" t on t."id" = tl."teamId"
             where tl."lang" = :'lang'
               and case when :'slug' = '' then tl."packName" = 'plain' else t."slug" = :'slug' end`,
    encoding: "utf8",
  }).trim();
  if (row) {
    const [id, packName] = row.split("|");
    return { id, packName };
  }
  throw new Error(slug ? `no team ${slug} voices ${lang}` : `${lang} has no team with plain packs: name one with --team`);
}

/** scriptTeam's id. */
export function scriptTeamId(database, lang, slug = null) {
  return scriptTeam(database, lang, slug).id;
}

/**
 * The encoding profile the build of `lang`'s pack ships: its team's packProfile (`team`, else the
 * release's), else ogg-q0-44k, which is also what a database from before migration 0146 has.
 */
export function packProfile(database, lang, team = null, env = process.env) {
  if (team && !UUID.test(team)) throw new Error(`${team} is not a team id`);
  const psql = (sql) =>
    execFileSync("psql", [database, "-tAX", "-v", "ON_ERROR_STOP=1", "-v", `lang=${lang}`, "-f", "-"], { input: sql, encoding: "utf8" }).trim();
  const column = psql(`select 1 from information_schema.columns where table_name = 'team' and column_name = 'packProfile'`);
  if (!column) return "ogg-q0-44k";
  return psql(`select coalesce((select "packProfile" from "team" where "id" = ${team ? `'${team}'::uuid` : releaseTeamSql(`:'lang'`, env)}), 'ogg-q0-44k')`);
}
