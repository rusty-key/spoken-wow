/**
 * What a press of Release would send that players do not have yet: the audio that went live in a
 * section since its last release, and the lines whose text changed without new audio.
 *
 * Not the release's own comparison, which needs the pack built and hashed against the channel
 * and takes minutes. This reads the section's current takes in the language, which the build
 * starts from, and keeps those that became current after the last run that released or found
 * nothing to release started. The build also leaves out takes no line names any more; one of
 * those counts here until a release finds it unchanged, which is why the review says its numbers
 * can differ. A new take is a row of its own; putting an older version back writes none, so
 * restores come from the activity log.
 *
 * A voice actor team's packs ship its recordings instead, the newest of each file not deleted, so
 * its counts read those: deleting the newest puts the one before it back.
 */
import "server-only";

import { barkLineIdSql, barkTypeSql } from "@/lib/contributions/naming";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";
import { gameOf, ownerOf, readAsActing, teamKindOf } from "@/lib/teams/store";
import { namesOf } from "@/lib/users/store";

import { isStoryClipSql, SPOKEN_WORDS, STORY_LINES } from "../../../../../pipelines/lib/stories.mjs";

import { type PendingChange, type PendingView, type ReleaseSection } from "./sections";
import { iconChangedSections, lastReleasedAt } from "./store";

/** As many as the dialog lists; the counts are of all of them. */
const LISTED = 200;

/** The id without its `~voice`: only the line has text, not each voice it is made in. */
const baseLineSql = (column: string) => `split_part(${column}, '~', 1)`;

/** What a language calls an entity: `kind` and `id` are SQL expressions, `lang` $2 or a literal. */
const nameSql = (game: Game, kind: string, id: string, lang = "$2") =>
  `(select n."name" from ${tableOf(game, "entity_name")} n
     where n."kind" = ${kind} and n."entityId" = ${id} and n."lang" = ${lang} and n."isCurrent")`;

const ENGLISH = `'${BASE_LANG}'`;

/** `alias` is a book_page row; of several owners, the first names it. */
const ownerNameSql = (game: Game, alias: string) =>
  nameSql(game, `case ${alias}."ownerKind" when 'object' then 'gameobject' else 'item' end`, `${alias}."ownerIds"[1]::text`);

/**
 * Per section, what a line is called and what it says, in the language: the reviewer reads
 * German, not ids. Each is a lateral join on `c` and yields "title" and "text"; a line with no
 * text row yet yields nulls and shows by its id. Gossip has no quest, so it is titled as gossip.
 * Names come from entity_name first: on another language's own rows a title is often English or null.
 */
const textSql = (game: Game): Record<ReleaseSection, string> => ({
  // A bark (n:{gameFile}:{type}) has no quest_line row; it is titled by its type and kind.
  quests: `(select coalesce(${nameSql(game, "'quest'", `l."questId"::text`)}, l."questTitle",
                             ${nameSql(game, "'quest'", `l."questId"::text`, ENGLISH)},
                             case when l."lineId" like any(array['g:%', 'f:%']) then 'Gossip' end) as "title", l."text"
              from ${tableOf(game, "quest_line")} l
             where l."lineId" = ${baseLineSql(`c."lineId"`)} and l."lang" = $2 and l."isCurrent" order by l."variant" limit 1)
            union all
            (select ${barkTypeSql("b")} || ' ' || b."kind", b."text"
               from "npc_bark" b
              where c."lineId" like 'n:%' and b."lang" = $2 and b."isCurrent"
                and c."lineId" = ${barkLineIdSql("b")})
            limit 1`,
  places: `select coalesce(${nameSql(game, `l."kind"`, `l."lineId"`)}, l."name") as "title", coalesce(l."full", l."short") as "text" from ${tableOf(game, "lore_line")} l
            where l."lineId" = c."lineId" and l."lang" = $2 and l."isCurrent" limit 1`,
  // A page without an owner goes by its book's first page, so a book's pages share one heading.
  readables: `select coalesce(${ownerNameSql(game, "p")}, ${ownerNameSql(game, "f")},
                              nullif(trim(ft."title"), ''), nullif(trim(l."title"), '')) as "title", l."text"
                from ${tableOf(game, "book_line")} l
                left join ${tableOf(game, "book_page")} p on p."lineId" = l."lineId"
                left join lateral (select * from ${tableOf(game, "book_page")} o
                                    where o."bookId" = p."bookId" and o."aliasOf" is null
                                    order by o."pageNumber" limit 1) f on true
                left join ${tableOf(game, "book_line")} ft
                  on ft."lineId" = f."lineId" and ft."lang" = $2 and ft."isCurrent"
               where l."lineId" = c."lineId" and l."lang" = $2 and l."isCurrent" limit 1`,
  bosses: `select concat_ws(' · ',
                    coalesce(${nameSql(game, "'instance'", `b."map"::text`)}, ${nameSql(game, "'instance'", `b."map"::text`, ENGLISH)}),
                    coalesce(${nameSql(game, "'boss'", `b."id"::text`)}, ${nameSql(game, "'boss'", `b."id"::text`, ENGLISH)}, b."key")) as "title", l."text" from ${tableOf(game, "boss")} b
             join ${tableOf(game, "boss_line")} l on l."bossId" = b."id" and l."lang" = $2 and l."isCurrent"
            where c."lineId" = 'boss:' || b."map" || ':' || b."key" limit 1`,
  stories: `select v."doc"->>'title' as "title", ${SPOKEN_WORDS} as "text" from "story_version" v
             ${STORY_LINES}
            where v."storyId" = split_part(c."lineId", ':', 2) and v."lang" = $2 and v."isCurrent"
              and l."line"->>'id' = split_part(c."lineId", ':', 3) limit 1`,
});

/**
 * Per section, the takes its build leaves out, as a condition on `t`: a retired boss ships none,
 * and neither does a clip no current story has.
 */
const shippedSql = (game: Game): Record<ReleaseSection, string> => ({
  quests: "",
  places: "",
  readables: "",
  bosses: `and not exists (select 1 from ${tableOf(game, "boss")} b
                            where 'boss:' || b."map" || ':' || b."key" = t."lineId" and b."retired")`,
  stories: `and ${isStoryClipSql('t."lineId"')}`,
});

type Row = {
  file: string;
  lineId: string | null;
  version: number;
  at: Date;
  by: string | null;
  kind: "new" | "restored";
  title: string | null;
  text: string | null;
  /** The take live now, which a staged version's line may no longer have. */
  current: number | null;
};

/**
 * Per file, the version that was live at `at` (a parameter, null for none): the one the file's
 * last cut or restore up to then made live, or, for a file older than the activity log, its
 * newest version from then. As `file, version`, computed once per query rather than per take.
 */
function liveAt(at: string): string {
  return `select f."file", coalesce(a."version", f."version") as "version"
    from (select o."file", max(o."version") as "version" from "take" o
           where o."source" = $1 and o."lang" = $2 and o."teamId" = spoken_team()
             and o."createdAt" <= ${at}
           group by o."file") f
    left join (select distinct on (e."subject") e."subject", (e."detail"->>'version')::int as "version"
                 from "activity" e
                where e."lang" = $2 and e."source" = $1 and e."kind" in ('take.generated', 'take.imported', 'take.restored')
                  and e."at" <= ${at}
                order by e."subject", e."at" desc) a on a."subject" = f."file"`;
}

/**
 * Whether take `t` is the one live at `$4` (with `until_live` joined on its file), or live now
 * without `$4`.
 */
const LIVE = `($4::timestamptz is null and t."isCurrent"
    or $4::timestamptz is not null and t."createdAt" <= $4 and t."version" is not distinct from until_live."version")`;

/**
 * Every file whose live audio changed since `$3`, as `file, lineId, version, at, by, kind`: the
 * acting team's takes, which its release builds from. Read as no team, it is none.
 * With `$4`, as it stood then: what a release that started at `$4` built from; without, the takes
 * live now.
 *
 * A restore counts only when it put back something other than what was live at `$3`: cutting
 * v3 and going back to v2 is an undo, and players already have v2.
 */
function changed(game: Game, section: ReleaseSection): string {
  const shipped = shippedSql(game)[section];
  return `
  with until_live as (${liveAt("$4::timestamptz")}),
       since_live as (${liveAt("$3::timestamptz")})
  select t."file", t."lineId", t."version", t."createdAt" as "at", t."createdBy" as "by", 'new' as "kind"
    from "take" t
    left join until_live on until_live."file" = t."file"
   where t."source" = $1 and t."lang" = $2 and ${LIVE} and t."teamId" = spoken_team()
     and ($3::timestamptz is null or t."createdAt" > $3) ${shipped}
  union all
  -- A file restored and regenerated since counts once, as the newer take; restored twice, once,
  -- at the latest.
  select * from (
    select distinct on (a."subject") a."subject", t."lineId", t."version", a."at", a."actorId", 'restored'
      from "activity" a
      join "take" t on t."source" = a."source" and t."lang" = a."lang" and t."file" = a."subject"
                   and t."teamId" = spoken_team()
      left join until_live on until_live."file" = t."file"
      left join since_live on since_live."file" = t."file"
     where $3::timestamptz is not null and a."kind" = 'take.restored' and a."lang" = $2
       and a."source" = $1 and a."at" > $3 and ($4::timestamptz is null or a."at" <= $4)
       and ${LIVE} and t."createdAt" <= $3 ${shipped}
       and t."version" is distinct from since_live."version"
     order by a."subject", a."at" desc
  ) restored`;
}

/**
 * Per file, the recording live at `at` (a parameter, null for now): the newest made by then and
 * not deleted by then. As `file, lineId, version, createdAt, createdBy`.
 */
function recordingAt(at: string): string {
  return `select distinct on (r."file") r."file", r."lineId", r."version", r."createdAt", r."createdBy"
    from "recording" r
   where r."source" = $1 and r."lang" = $2 and r."teamId" = spoken_team()
     and (${at} is null and r."deletedAt" is null
          or ${at} is not null and r."createdAt" <= ${at} and (r."deletedAt" is null or r."deletedAt" > ${at}))
   order by r."file", r."version" desc`;
}

/**
 * The last deletion of the recordings of file `file` (a column reference), as
 * `"deletedAt", "deletedBy"`, within the `bounds` condition on `d`. `newer` narrows which versions
 * count.
 */
const lastDeleted = (file: string, bounds: string, newer = "") => `select d."deletedAt", d."deletedBy" from "recording" d
    where d."source" = $1 and d."lang" = $2 and d."file" = ${file} and d."teamId" = spoken_team() ${newer}
      and ${bounds}
    order by d."deletedAt" desc limit 1`;

/** The deletions a changed-since comparison counts: after `$3` and up to `$4`, or now. */
const SINCE_BOUNDS = `d."deletedAt" > $3 and ($4::timestamptz is null or d."deletedAt" <= $4)`;

/**
 * changed for a voice actor team: every file whose live recording at `$4` (or now) is not the one
 * live at `$3`. One made since is new; an older one is back because a newer one was deleted, by
 * whoever deleted it last. A file with none live any more leaves the pack, which players hear as
 * the clip they had going away, so it counts as put back, at the version they had.
 */
function recordingsChanged(game: Game, section: ReleaseSection): string {
  const shipped = shippedSql(game)[section];
  const made = `($3::timestamptz is null or t."createdAt" > $3)`;
  return `
  with until_live as (${recordingAt("$4::timestamptz")}),
       since_live as (${recordingAt("$3::timestamptz")})
  select t."file", t."lineId", t."version",
         case when ${made} then t."createdAt" else gone."deletedAt" end as "at",
         case when ${made} then t."createdBy" else gone."deletedBy" end as "by",
         case when ${made} then 'new' else 'restored' end as "kind"
    from until_live t
    left join since_live s on $3::timestamptz is not null and s."file" = t."file"
    left join lateral (${lastDeleted('t."file"', SINCE_BOUNDS, `and d."version" > t."version"`)}) gone on true
   where t."version" is distinct from s."version" ${shipped}
  union all
  select t."file", t."lineId", t."version", gone."deletedAt", gone."deletedBy", 'restored'
    from since_live t
    left join until_live u on u."file" = t."file"
    cross join lateral (${lastDeleted('t."file"', SINCE_BOUNDS)}) gone
   where $3::timestamptz is not null and u."file" is null ${shipped}`;
}

async function shipsRecordings(lang: Lang): Promise<boolean> {
  const team = await ownerOf(lang);
  return team ? (await teamKindOf(team)) === "va" : false;
}

/**
 * Text the release rebuilds into the pack's lookup without any audio changing: an edited or
 * retired line, a renamed one, one ignored or let back in. Distinct lines, not edits, and none
 * that has a new take too, since that line is counted with the audio already. The stories' pack
 * holds no text, but an edit may cut a line from it or change who tells it.
 */
const TEXT_KINDS = ["text.edited", "text.restored", "text.retired", "line.deleted", "line.undeleted", "ignore.set", "ignore.cleared",
  "story.archived", "story.unarchived", "story.tellers"];

/**
 * The name kinds each section's build reads as they stand on the site. A name's activity row has
 * no section, so its kind is what says which pack it changes. Quest titles ship from quest_line,
 * and readables' lookup takes only extracted and contributed names, so a site edit of either
 * reaches no pack and would read as a release with nothing in it.
 */
const SHIPPED_NAMES: Record<ReleaseSection, readonly string[]> = {
  quests: ["creature", "gameobject", "item"],
  places: ["zone", "subzone"],
  readables: [],
  bosses: ["boss"],
  stories: [],
};

/**
 * With `list` false, the counts alone: the release page asks for those on every check, and the
 * list with its text lookups only when a review opens. `people` (with the list by default) names
 * who made them, as the review page shows without the list. With `until`, the changes up to then
 * and the takes live then: a staged version, which built from what was live when it started.
 */
export async function pendingChanges(
  section: ReleaseSection,
  lang: Lang,
  since: Date | null,
  { list = true, people = list, until = null }: { list?: boolean; people?: boolean; until?: Date | null } = {},
): Promise<PendingView> {
  const recorded = await shipsRecordings(lang);
  const game = await gameOf(lang);
  const query = recorded ? recordingsChanged(game, section) : changed(game, section);
  return summarize(game, section, lang, query, [since, until], { list, people, since, until, recorded });
}

/**
 * The lines of staged run `$3`'s pack (its `takes`, as sounds.mjs recorded them) whose take is not
 * the one players have: none of `$4`'s, the release they have, or another version or hash of it.
 * As `file, lineId, version, at, by, kind`: an older version than one cut before the build counts
 * as put back. `clips` is the table the pack was built from, "take" or "recording".
 *
 * From recordings, a file players have that the pack leaves out counts too, as put back like in
 * recordingsChanged: its recordings were all deleted before the build.
 */
const staged = (clips: "take" | "recording") => `
  with picked as (select p.key as "file", (p.value->>'version')::int as "version", p.value->>'sha256' as "sha256",
                         coalesce(r."startedAt", r."createdAt") as "built"
                    from "release_run" r, jsonb_each(r."takes") p where r."id" = $3),
       had as (select p.key as "file", (p.value->>'version')::int as "version", p.value->>'sha256' as "sha256"
                 from "release_run" r, jsonb_each(r."takes") p where r."id" = $4)
  select p."file", t."lineId", p."version", coalesce(t."createdAt", p."built") as "at", t."createdBy" as "by",
         case when exists (select 1 from "${clips}" n
                            where n."source" = $1 and n."lang" = $2 and n."file" = p."file"
                              and n."teamId" = spoken_team()
                              and n."version" > p."version" and n."createdAt" <= p."built")
              then 'restored' else 'new' end as "kind"
    from picked p
    left join had h on h."file" = p."file"
    left join "${clips}" t on t."source" = $1 and t."lang" = $2 and t."file" = p."file" and t."version" = p."version"
                      and t."teamId" = spoken_team()
   where h."file" is null or h."version" is distinct from p."version" or h."sha256" is distinct from p."sha256"
  ${clips === "recording" ? removed() : ""}`;

/**
 * The files players have that the staged pack leaves out, as `staged`'s rows: all their recordings
 * were deleted before the build started. Reads `staged`'s `picked` and `had`.
 */
const removed = () => `
  union all
  select h."file", t."lineId", h."version", coalesce(gone."deletedAt", b."built"), gone."deletedBy", 'restored'
    from had h
    cross join (select coalesce(r."startedAt", r."createdAt") as "built" from "release_run" r where r."id" = $3) b
    left join "recording" t on t."source" = $1 and t."lang" = $2 and t."file" = h."file" and t."version" = h."version"
                           and t."teamId" = spoken_team()
    left join lateral (${lastDeleted('h."file"', 'd."deletedAt" <= b."built"')}) gone on true
   where not exists (select 1 from picked p where p."file" = h."file")`;

/**
 * What staged run `runId` changes for players, from the takes its pack was built from rather than
 * from the takes live when it started: each line it holds whose take players do not have from
 * `playersHave`, the team's release they have, or every line when that is null. Read as the run's
 * team. `since` and `until` count the text changes, which no take records.
 */
export async function stagedChanges(
  section: ReleaseSection,
  lang: Lang,
  runId: string,
  playersHave: string | null,
  { list = true, people = list, since, until }: { list?: boolean; people?: boolean; since: Date | null; until: Date | null },
): Promise<PendingView> {
  const recorded = await shipsRecordings(lang);
  const query = staged(recorded ? "recording" : "take");
  return summarize(await gameOf(lang), section, lang, query, [runId, playersHave], { list, people, since, until, recorded });
}

/** Per changed file `c`, the version live now as "version", which a staged one may no longer be. */
const LIVE_NOW = {
  take: `select n."version" from "take" n
          where n."source" = $1 and n."lang" = $2 and n."file" = c."file" and n."isCurrent"
            and n."teamId" = spoken_team()`,
  recording: `select n."version" from "recording" n
               where n."source" = $1 and n."lang" = $2 and n."file" = c."file" and n."deletedAt" is null
                 and n."teamId" = spoken_team()
               order by n."version" desc limit 1`,
};

/** Counts, people and the newest lines of `CHANGED`, a query on `$1` section and `$2` language then `extra`. */
async function summarize(
  game: Game,
  section: ReleaseSection,
  lang: Lang,
  CHANGED: string,
  extra: unknown[],
  {
    list,
    people: withPeople,
    since,
    until,
    recorded,
  }: { list: boolean; people: boolean; since: Date | null; until: Date | null; recorded: boolean },
): Promise<PendingView> {
  const params = [section, lang, ...extra];
  // One after another: a page asks for every section at once, and each query here holds a
  // connection of its own while it runs.
  const byPerson = await readAsActing<{ by: string | null; count: string; restored: string }>(
    lang,
    `select "by", count(*) as "count", count(*) filter (where "kind" = 'restored') as "restored"
       from (${CHANGED}) c group by "by" order by count(*) desc`,
    params,
  );
  const rows = list
    ? await readAsActing<Row>(
        lang,
        `select c.*, x."title", x."text", live_now."version" as "current"
           from (select * from (${CHANGED}) changed order by "at" desc limit ${LISTED}) c
           left join lateral (${textSql(game)[section]}) x on true
           left join lateral (${LIVE_NOW[recorded ? "recording" : "take"]}) live_now on true
          order by c."at" desc`,
        params,
      )
    : [];
  // Everybody in the list, restores included, so a person's chip counts the rows it filters to.
  const people = withPeople ? byPerson : [];
  const textChanges = await textChangeCount(section, lang, since, until);
  const names = await namesOf([...rows.map((row) => row.by), ...people.map((row) => row.by)]);
  const name = (id: string | null) => (id ? (names.get(id) ?? null) : null);
  const changes: PendingChange[] = rows.map((row) => ({
    file: row.file,
    lineId: row.lineId,
    version: row.version,
    at: row.at.toISOString(),
    byId: row.by,
    by: name(row.by),
    kind: row.kind,
    title: row.title,
    text: row.text,
    current: row.current === row.version ? null : row.current,
  }));
  return {
    since: since?.toISOString() ?? null,
    count: byPerson.reduce((sum, row) => sum + Number(row.count), 0),
    restored: byPerson.reduce((sum, row) => sum + Number(row.restored), 0),
    textChanges,
    icon: false,
    people: people.map((row) => ({ id: row.by, name: name(row.by), count: Number(row.count) })),
    changes,
  };
}

/**
 * Lines whose text the release rebuilds with no new audio (TEXT_KINDS), since `since` and up to
 * `until` when given. A line with a take counted as its audio is left out: with `until`, the take
 * live then, which a release that started then built from, not one recut since.
 */
export async function textChangeCount(section: ReleaseSection, lang: Lang, since: Date | null, until: Date | null): Promise<number> {
  // Before any release everything goes out anyway, so there is nothing to add.
  if (!since) return 0;
  const audio = (await shipsRecordings(lang))
    ? `select 1 from (${recordingAt("$4::timestamptz")}) t
        where ${baseLineSql(`t."lineId"`)} = coalesce(a."lineId", a."subject") and t."createdAt" > $3`
    : `select 1 from "take" t
         left join until_live on until_live."file" = t."file"
        where t."source" = $1 and t."lang" = $2 and ${LIVE}
          and ${baseLineSql(`t."lineId"`)} = coalesce(a."lineId", a."subject") and t."createdAt" > $3`;
  const rows = await readAsActing<{ count: string }>(
    lang,
    `with until_live as (${liveAt("$4::timestamptz")})
     select count(distinct coalesce(a."lineId", a."subject")) as "count" from "activity" a
      where a."at" > $3 and ($4::timestamptz is null or a."at" <= $4)
        and ((a."lang" = $2 and a."source" = $1 and a."kind" = any($5::text[]))
             -- An ignore in every language has no language of its own, and the build applies it.
             or (a."lang" is null and a."source" = $1 and a."kind" in ('ignore.set', 'ignore.cleared'))
             or (a."lang" = $2 and a."source" is null and a."kind" in ('name.edited', 'name.restored', 'name.retired', 'name.observed')
                 and split_part(a."subject", ':', 1) = any($6::text[])))
        and not exists (${audio})`,
    [section, lang, since, until, TEXT_KINDS, SHIPPED_NAMES[section]],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Each section is counted from its own last release. */
export async function pendingBySection(
  lang: Lang,
  sections: readonly ReleaseSection[],
): Promise<Partial<Record<ReleaseSection, PendingView>>> {
  const [released, icons] = await Promise.all([lastReleasedAt(lang), iconChangedSections(lang)]);
  const counted = await Promise.all(
    sections.map(async (section) => {
      const pending = await pendingChanges(section, lang, released.get(section) ?? null, { list: false });
      return [section, { ...pending, icon: icons.includes(section) }] as const;
    }),
  );
  return Object.fromEntries(counted);
}
