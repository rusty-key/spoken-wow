// The team a release builds for, and the language it builds in, read from the database: the
// builders take a language from its `language` row, not from pipelines/lib/locales.mjs, so a
// language only the site knows can ship (docs/platform/TEAMS.md, *Releases*).
//
// A team's pack name in the language decides its folders: `plain` builds `<Pack>_<lang>`, `slug`
// `<Pack>_<lang>_<slug>` (scripts/lib/packs.mjs teamFolder).
import { DEFAULT_GAME } from "../../pipelines/lib/games.mjs";
import { derivedFolders, loadPacks, packSlug } from "../lib/packs.mjs";

/** Every language's English and native names, which index-v2.json carries for the Manager. */
export async function languageNames(db) {
  const { rows } = await db.query(
    `select "code", "name", "native" from "language" where "name" is not null and "native" is not null order by "code"`,
  );
  return rows.map(({ code, name, native }) => ({ code, name, native }));
}

/**
 * `slug` null is the language's only Classic team: `make manager-release`, or a press from before the
 * site named the team. A language with several has no default, so one must be named, as must a
 * Retail team, which is never a language's own.
 */
export async function releaseTeam(db, lang, slug = null) {
  const { rows: languages } = await db.query(
    `select "code", "name", "native", "client" from "language" where "code" = $1`,
    [lang],
  );
  if (languages.length === 0) throw new Error(`${lang} is not a language`);
  const { rows } = await db.query(
    `select t."id", t."slug", t."name", t."official", t."kind", t."game", tl."packName", d."url" as "donation"
       from "team" t join "team_language" tl on tl."teamId" = t."id"
       left join "pack_donation" d on d."teamId" = t."id" and d."lang" = tl."lang"
      where tl."lang" = $1 and case when $2::text is null then t."game" = $3 else t."slug" = $2 end`,
    [lang, slug, DEFAULT_GAME],
  );
  if (rows.length === 0) throw new Error(slug === null ? `${lang} has no team` : `no team ${slug} voices ${lang}`);
  if (rows.length > 1) throw new Error(`${lang} has several teams: name one with --team`);
  const [team] = rows;
  const [language] = languages;
  // The database refuses it too: a plain pack's folder is Classic's.
  if (team.game !== DEFAULT_GAME && packSlug(team) === null) throw new Error(`${team.slug} is a ${team.game} team, whose packs must carry its slug`);
  return {
    id: team.id,
    slug: team.slug,
    name: team.name,
    official: team.official,
    packName: team.packName,
    kind: team.kind,
    game: team.game,
    donation: team.donation,
    authors: await teamAuthors(db, team.id, lang),
    language: { code: language.code, name: language.name, native: language.native, client: language.client },
  };
}

/** The accounts the maintainers test with, named "Test" or "Test <something>". */
const TEST_NAME = /^test\b/i;

/**
 * The names the Manager credits a team's packs in `lang` to: its members there, admins first, then
 * by who joined first. A name left blank, an account banned now, a test account ("Test", "test 2")
 * and a voice actor who holds nothing but `record` are not credited: actors are credited on their
 * own overlay pack, and did not make the generated narration.
 */
export async function teamAuthors(db, teamId, lang) {
  const { rows } = await db.query(
    `select u."name"
       from "team_member" m join "user" u on u."id" = m."userId"
      where m."teamId" = $1 and m."lang" = $2
        and not (coalesce(u."banned", false) and (u."banExpires" is null or u."banExpires" > now()))
      group by u."id", u."name"
     having bool_or(m."capability" <> 'record')
      order by bool_or(m."capability" = 'admin') desc, min(m."grantedAt"), u."name"`,
    [teamId, lang],
  );
  // JavaScript's trim, not btrim: a name of ideographic spaces is blank too.
  return rows.map(({ name }) => name.trim()).filter((name) => name && !TEST_NAME.test(name));
}

/**
 * The actors a voice actor team's pack of `section` in `lang` credits: whoever made a recording it
 * ships, once each, in the order they first recorded one of those.
 */
export async function liveActors(db, section, lang, teamId) {
  const { rows } = await db.query(
    `select "credit" from live_clip($1, $2, $3::uuid) where "recorded" group by "credit" order by min("createdAt"), "credit"`,
    [section, lang, teamId],
  );
  return rows.map(({ credit }) => credit);
}

/**
 * Every folder the pack of the team `slug` in `section` and `lang` can have, as its releases build
 * them: what a delisting takes off the channel (`cli.mjs delist`).
 */
export async function teamPackFolders(db, section, lang, slug, packs = loadPacks()) {
  const team = await releaseTeam(db, lang, slug);
  return derivedFolders(section, lang, packSlug(team), packs, team.game).map((p) => p.folder);
}
