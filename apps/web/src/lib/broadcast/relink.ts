/**
 * Upgrading gossip lines and lines said in chat as BroadcastText rows arrive.
 *
 * A line minted before its id was known has no gossip_broadcast row, and a moment minted twice
 * (a Portuguese line, then the English one) is two lines. Relinking does two things:
 *
 *   1. gives each line without an id the lowest id whose text in one of the line's languages
 *      reads the same, in the form its speakers' sex shows (contributions/gossip.ts's rule).
 *      A chat line gets every such id, since the line it duplicates can be named by any of them;
 *   2. merges duplicates: lines that speak one id, have the same speakers, and read the same in
 *      every language both have. Two greetings must share a language. Two chat lines need not:
 *      the addon files a chat line under its id or its text, so a pack that has one of the two
 *      would miss the other. A greeting and a chat line are never duplicates, and player-gender
 *      forms merge as one line. The preferred line stays (named by id, then English, then a
 *      language's own; then the older), takes the other's languages it lacks, and the other's
 *      rows stop being current (migration 0068). Nothing is renamed: the merged line's file
 *      keeps playing through GossipAliases, and its takes stay where they are.
 *
 * Lines of one moment that differ are left as they are, tied together by GossipAliases.
 */
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import { DEFAULT_GAME, type Game } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { FEMALE_FORM, lineRank, MALE_FORM, translateNewEnglish } from "@/lib/contributions/gossip";
import { answersQuestMomentSql, followupFileName, momentOf, momentSql } from "@/lib/contributions/naming";
import { tableOf } from "@/lib/tables";

/**
 * The text a client in the row's language shows: English's own, another language's localeText. A
 * chat line's translation written on the site has none, and its text stands for it.
 */
const SHOWN = `case when l."lang" = '${BASE_LANG}' then l."originalText"
                    when l."lineId" like 'f:%' then coalesce(l."localeText", l."text") else l."localeText" end`;

const SPOKEN = `l."source" in ('gossip', 'followup', 'chatter')`;

/** A chat line named by its BroadcastText id. Ten digits at most, so an all-digit text hash is not one. */
const namedById = (lineId: string) => `${lineId} ~ '^f:[0-9]{1,10}:'`;

/** `merges` is [merged line, the line it went into], without player-gender suffixes. */
export type Relinked = { linked: number; merges: [string, string][] };

/**
 * `dryRun` rolls back, for a report of what relinking would do. `lineIds` limits it to those
 * lines, for a test that must not touch the rest. `lang` is what one cache upload can have
 * changed: it links only by that language's text, at a ninth of the cost, and merges only the
 * lines it linked, since only a new id can make two lines one moment. `ids` are the rows a share
 * added to that language: it links by those alone, where reading every row of the language takes
 * a second under the lock, and anyone can send a share.
 */
export async function relinkGossip(
  game: Game,
  {
    dryRun = false,
    lineIds = null,
    lang = null,
    ids = null,
  }: { dryRun?: boolean; lineIds?: string[] | null; lang?: string | null; ids?: number[] | null } = {},
): Promise<Relinked> {
  const client = await db().connect();
  try {
    await client.query("begin");
    // One relink at a time: two would both find the same duplicates.
    await client.query(`select pg_advisory_xact_lock(hashtext('relink_gossip'))`);
    const linked = await linkByText(game, client, lineIds, lang, ids);
    const scope = lang === null ? lineIds : linked;
    const merges: [string, string][] = [];
    while (scope === null || scope.length) {
      const found = await mergeDuplicates(game, client, scope);
      if (!found.length) break;
      merges.push(...found);
    }
    await client.query(dryRun ? "rollback" : "commit");
    return { linked: linked.length, merges };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** The lines linked. */
async function linkByText(
  game: Game,
  client: PoolClient,
  lineIds: string[] | null,
  lang: string | null,
  ids: number[] | null,
): Promise<string[]> {
  // Each id's text in both forms and on both sides of a `$g` branch, so the join is on plain
  // values: an expression over both sides would compare every line with every row. Unbranched
  // too, since the client leaves a `$u` branch as it stands.
  const forms = (gender: string, form: string) =>
    `select b."lang", b."broadcastTextId", '${gender}' as "gender", unnest(gossip_readings(${form})) as "shown"
       from ${tableOf(game, "broadcast_text")} b
      where b."lang" in (select "lang" from line) and ($3::int[] is null or b."broadcastTextId" = any($3))`;
  const { rows } = await client.query<{ lineId: string }>(
    `with line as materialized (
       select l."lineId", l."lang", gossip_norm(${SHOWN}) as "shown",
              (select s."gender" from ${tableOf(game, "quest_line_speaker")} s
                where ${answersQuestMomentSql(`s."lineId"`, momentSql(`l."lineId"`))} limit 1) as "gender"
         from ${tableOf(game, "quest_line")} l
        where l."isCurrent" and ${SPOKEN} and coalesce(${SHOWN}, '') <> ''
          and ($1::text[] is null or l."lineId" = any($1))
          and ($2::text is null or l."lang" = $2)
          and case when l."lineId" like 'f:%' then not ${namedById(`l."lineId"`)}
                   else not exists (select 1 from ${tableOf(game, "gossip_broadcast")} g where g."lineId" = l."lineId") end
     ),
     shown as materialized (
       ${forms("male", MALE_FORM)}
       union all
       ${forms("female", FEMALE_FORM)}
     )
     insert into ${tableOf(game, "gossip_broadcast")} ("lineId", "broadcastTextId", "matchedBy")
     select m."lineId", m."broadcastTextId", 'text'
       from (select distinct line."lineId", f."broadcastTextId", min(f."broadcastTextId") over (partition by line."lineId") as "lowest"
               from line
               join shown f on f."lang" = line."lang" and f."shown" = line."shown"
                           and f."gender" = case when line."gender" = 'female' then 'female' else 'male' end) m
      where m."lineId" like 'f:%' or m."broadcastTextId" = m."lowest"
     on conflict do nothing
     returning "lineId"`,
    [lineIds, lang, ids],
  );
  return [...new Set(rows.map((row) => row.lineId))];
}

type Pair = { a: string; b: string; aCreated: Date; bCreated: Date };

/** One round of merges, each line at most once; the caller repeats until a round finds none. */
async function mergeDuplicates(
  game: Game,
  client: PoolClient,
  lineIds: string[] | null,
): Promise<[string, string][]> {
  const created = (moment: string) =>
    `(select min("createdAt") from ${tableOf(game, "quest_line")} where ${answersQuestMomentSql(`"lineId"`, moment)})`;
  const { rows } = await client.query<Pair>(
    `with cur as materialized (
       select ${momentSql(`l."lineId"`)} as "moment", l."lang",
              array_agg(distinct gossip_norm(coalesce(${SHOWN}, ''))) as "shown"
         from ${tableOf(game, "quest_line")} l
        where l."isCurrent" and ${SPOKEN} and l."variant" = 0
        group by 1, 2
     ),
     spoken as materialized (
       select ${momentSql(`"lineId"`)} as "moment", "broadcastTextId" from ${tableOf(game, "gossip_broadcast")}
       union
       select "moment", split_part("moment", ':', 2)::bigint from cur where ${namedById(`"moment"`)}
     ),
     voices as materialized (
       select ${momentSql(`s."lineId"`)} as "moment",
              string_agg(distinct s."npcType" || ':' || s."npcId" || ':' || s."race" || ':' || s."gender", ',') as "sig"
         from ${tableOf(game, "quest_line_speaker")} s
        where ${momentSql(`s."lineId"`)} in (select "moment" from spoken)
        group by 1
     ),
     keyed as materialized (
       select p."broadcastTextId", v."sig", p."moment"
         from spoken p join voices v using ("moment")
        where exists (select 1 from cur c where c."moment" = p."moment")
     ),
     pairs as (
       select distinct x."moment" as "a", y."moment" as "b"
         from keyed x
         join keyed y on y."broadcastTextId" = x."broadcastTextId" and y."sig" = x."sig" and y."moment" > x."moment"
        where ($1::text[] is null or x."moment" = any($1) or y."moment" = any($1))
          and left(x."moment", 2) = left(y."moment", 2)
          -- Two voices of one chat line: each has its own recording.
          and not (${namedById(`x."moment"`)} and ${namedById(`y."moment"`)})
     ),
     same as (
       select p."a", p."b"
         from pairs p
         join cur ca on ca."moment" = p."a"
         join cur cb on cb."moment" = p."b" and cb."lang" = ca."lang"
        group by 1, 2
       having bool_and(ca."shown" = cb."shown")
       union all
       select p."a", p."b"
         from pairs p
        where p."a" like 'f:%'
          and not array(select "lang" from cur where "moment" = p."a")
                  && array(select "lang" from cur where "moment" = p."b")
          -- Words two named lines share say nothing of which one a line is; aliases tie it to both.
          and not exists (select 1 from pairs o
                           where o <> p
                             and ((o."a" in (p."a", p."b") and ${namedById(`o."b"`)})
                               or (o."b" in (p."a", p."b") and ${namedById(`o."a"`)})))
     )
     select s."a", s."b", ${created(`s."a"`)} as "aCreated", ${created(`s."b"`)} as "bCreated"
       from same s
      order by 1, 2`,
    [lineIds && [...new Set(lineIds.map(momentOf))]],
  );

  const touched = new Set<string>();
  const merged: [string, string][] = [];
  for (const pair of rows) {
    if (touched.has(pair.a) || touched.has(pair.b)) continue;
    const [survivor, loser] = preferred(pair) ? [pair.a, pair.b] : [pair.b, pair.a];
    await merge(game, client, survivor, loser);
    touched.add(pair.a);
    touched.add(pair.b);
    merged.push([loser, survivor]);
  }
  return merged;
}

/** Whether `a` is the line that stays: named by id, then English, then a language's own; then the older. */
function preferred({ a, b, aCreated, bCreated }: Pair): boolean {
  if (lineRank(a) !== lineRank(b)) return lineRank(a) < lineRank(b);
  if (aCreated.getTime() !== bCreated.getTime()) return aCreated < bCreated;
  return a < b;
}

async function merge(game: Game, client: PoolClient, survivor: string, loser: string): Promise<void> {
  // The languages only the merged line has: its rows, over the survivor's id and file, with its
  // speakers in that language when the survivor has none there. Each keeps its own player-gender form.
  const { rows: english } = await client.query<{ moment: string }>(
    `select distinct ${momentSql(`"lineId"`)} as "moment" from ${tableOf(game, "quest_line")}
      where (${answersQuestMomentSql(`"lineId"`, "$1")} or ${answersQuestMomentSql(`"lineId"`, "$2")})
        and "lang" = '${BASE_LANG}' and "isCurrent"`,
    [survivor, loser],
  );
  const stem = survivor.startsWith("f:") ? followupFileName(survivor) : survivor.slice(2);
  const over = (lineId: string) => `$1 || substr(${lineId}, length($2) + 1)`;
  const { rows: copied } = await client.query<{ lang: string }>(
    `insert into ${tableOf(game, "quest_line")}
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
        "questTitle", "playerGender", "fileName", "text", "originalText", "localeText",
        "generatable", "skipReason", "editedBy", "note", "readerGenders")
     select ${over(`l."lineId"`)}, l."variant", l."lang",
            coalesce((select max(v."version") from ${tableOf(game, "quest_line")} v
                       where v."lineId" = ${over(`l."lineId"`)} and v."variant" = l."variant" and v."lang" = l."lang"), 0) + 1,
            true, l."origin", l."source", l."questId", l."questTitle", l."playerGender",
            case when l."playerGender" is null then $3 else l."playerGender" || '-' || $3 end,
            l."text", l."originalText", l."localeText", l."generatable", l."skipReason",
            l."editedBy", l."note", l."readerGenders"
       from ${tableOf(game, "quest_line")} l
      where ${answersQuestMomentSql(`l."lineId"`, "$2")} and l."isCurrent"
        and not exists (select 1 from ${tableOf(game, "quest_line")} t
                         where ${answersQuestMomentSql(`t."lineId"`, "$1")} and t."variant" = l."variant" and t."lang" = l."lang" and t."isCurrent")
     returning "lang"`,
    [survivor, loser, stem],
  );
  const langs = [...new Set(copied.map((row) => row.lang))];
  if (langs.length) {
    await client.query(`select pg_advisory_xact_lock(hashtext('quest_line_speaker.contributed_ord'))`);
    await client.query(
      `insert into ${tableOf(game, "quest_line_speaker")}
         ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender",
          "flavor", "voice", "contributionId", "addedBy")
       select ${over(`s."lineId"`)}, s."variant", s."lang",
              (select coalesce(max(o."ord"), 0) from ${tableOf(game, "quest_line_speaker")} o where o."lang" = s."lang")
                + row_number() over (partition by s."lang" order by s."ord"),
              s."npcType", s."npcId", s."npcName", s."race", s."gender", s."flavor", s."voice", s."contributionId", s."addedBy"
         from ${tableOf(game, "quest_line_speaker")} s
        where ${answersQuestMomentSql(`s."lineId"`, "$2")} and s."lang" = any($3::text[])
          and not exists (select 1 from ${tableOf(game, "quest_line_speaker")} t
                           where ${answersQuestMomentSql(`t."lineId"`, "$1")} and t."lang" = s."lang")`,
      [survivor, loser, langs],
    );
  }
  if (english.length === 1) {
    const kept = (await client.query<{ lang: string }>(
      `select distinct "lang" from ${tableOf(game, "quest_line")} where ${answersQuestMomentSql(`"lineId"`, "$1")} and "isCurrent"`,
      [survivor],
    )).rows.map((row) => row.lang).filter((lang) => !langs.includes(lang));
    await translateNewEnglish(game, client, survivor, english[0].moment === survivor ? langs : kept);
  }
  // An id a chat line is named by is its only one: a second would tie it to another named line.
  await client.query(
    `insert into ${tableOf(game, "gossip_broadcast")} ("lineId", "broadcastTextId", "matchedBy")
     select t."lineId", g."broadcastTextId", min(g."matchedBy")
       from (select distinct "lineId" from ${tableOf(game, "quest_line")}
              where ${answersQuestMomentSql(`"lineId"`, "$1")} and "isCurrent" and not ${namedById(`"lineId"`)}) t
      cross join ${tableOf(game, "gossip_broadcast")} g
      where ${answersQuestMomentSql(`g."lineId"`, "$2")}
      group by 1, 2
     on conflict do nothing`,
    [survivor, loser],
  );
  if (game === DEFAULT_GAME) {
    // Or a greeting Forever sent under the merged id would read as only its survivor's client's.
    await client.query(
      `insert into "line_client" as c ("subject", "version", "seeded", "firstSeenAt")
       select $1, "version", "seeded", "firstSeenAt" from "line_client" where "subject" = $2
       on conflict ("subject", "version") do update
         set "seeded" = c."seeded" and excluded."seeded", "firstSeenAt" = least(c."firstSeenAt", excluded."firstSeenAt")`,
      [survivor, loser],
    );
  }
  // Each form goes into the survivor's same one, or the one a survivor split otherwise has.
  const { rows: gone } = await client.query<{ lineId: string }>(
    `insert into ${tableOf(game, "gossip_merge")} ("lineId", "mergedInto")
     select distinct l."lineId",
            (select t."lineId" from ${tableOf(game, "quest_line")} t
              where ${answersQuestMomentSql(`t."lineId"`, "$1")} and t."isCurrent"
              order by t."lineId" <> ${over(`l."lineId"`)}, t."lineId" limit 1)
       from ${tableOf(game, "quest_line")} l
      where ${answersQuestMomentSql(`l."lineId"`, "$2")} and l."isCurrent"
     on conflict ("lineId") do update set "mergedInto" = excluded."mergedInto", "mergedAt" = now()
     returning "lineId"`,
    [survivor, loser],
  );
  await client.query(
    `update ${tableOf(game, "quest_line")} set "isCurrent" = false where ${answersQuestMomentSql(`"lineId"`, "$1")} and "isCurrent"`,
    [loser],
  );
  // A line merged earlier into the one merged now follows it.
  await client.query(
    `update ${tableOf(game, "gossip_merge")} m set "mergedInto" = n."mergedInto"
       from ${tableOf(game, "gossip_merge")} n where m."mergedInto" = n."lineId" and n."lineId" = any($1::text[])`,
    [gone.map((row) => row.lineId)],
  );
}
