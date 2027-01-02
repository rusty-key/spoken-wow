/**
 * Which line a greeting or a follow-up is, in any language.
 *
 * The client says who is speaking and shows the words, never the BroadcastText id. So a
 * contribution is matched in three steps, strongest first:
 *
 *   1. by its own words: a line this language already has with the same text, in the same
 *      voice (English asks the catalogue, as it always has);
 *   2. by BroadcastText: the id whose text in this language reads the same, in the form the
 *      speaker's sex shows, and the line of that id in the same voice (gossip_broadcast);
 *   3. failing both, a new line: `g:b{id}-{voice}` when the id is known, else `g:{md5}` in
 *      English and `g:{lang}-{md5}` in another language (naming.ts).
 *
 * A reviewer's pick of the English line comes before all three.
 *
 * A follow-up is matched the same way among the lines said in chat. Its BroadcastText id is in its
 * own id, `f:{id}:{voice}`; one minted before its id was known is `f:{md5}` or `f:{lang}-{md5}`,
 * and only those have gossip_broadcast rows, written by relinking (broadcast/relink.ts).
 *
 * A line is matched as its moment: languages split a moment by player gender each on their own, so
 * the English and its speakers can be under `f:9:orc-male` and the translation under its `:m`.
 *
 * A line found in step 2 may have no row in the contribution's language yet, and that row is
 * what accepting writes: a translation of its English, or, for a line English lacks, a row of
 * the language's own. Lines are never renamed: a moment minted twice before its id was known
 * is tied together by GossipAliases (tts_cli/gossip_text.py).
 */
import type { PoolClient } from "pg";

import { db } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";

import {
  answersQuestMomentSql,
  broadcastFollowupLineId,
  broadcastGossipStem,
  followupFileName,
  followupLineId,
  followupVoice,
  gossipHash,
  gossipLineId,
  gossipStemRank,
  localizedGossipStem,
  momentOf,
  momentSql,
  spokenSourceSql,
  type LineIdentity,
} from "./naming";

type Queryable = Pick<PoolClient, "query">;

/**
 * `race` and `gender` are the ones the speaker's voice's files are named by, not its NPC's type:
 * a gossip file is md5(text + race + gender), so a re-typed NPC keeps finding its lines.
 */
export type GossipSpeaker = {
  npcId: number;
  npcType: string;
  race: string;
  gender: string;
  voice: string;
};

/** The quest a follow-up was said after, which its line is listed under. */
export type FollowupQuest = Pick<LineIdentity, "questId" | "questTitle">;

/** A moment, its player-gender forms as one, as resolution sees it. */
export type MomentLine = {
  /** One of its lines: the plain one wherever its preferred language has that. */
  lineId: string;
  hasEnglish: boolean;
  hasLang: boolean;
  /** Whether this NPC already speaks it, in any language. */
  speaks: boolean;
};

/** What accepting a gossip contribution writes. */
export type GossipPlan =
  | { kind: "exists"; lineId: string; broadcastTextId: number | null }
  | { kind: "speaker"; lineId: string; broadcastTextId: number | null }
  | { kind: "translation"; lineId: string; addSpeaker: boolean; broadcastTextId: number | null }
  | { kind: "line"; identity: LineIdentity; broadcastTextId: number | null };

export const MALE_FORM = `coalesce(nullif(b."text", ''), b."text1")`;
export const FEMALE_FORM = `coalesce(nullif(b."text1", ''), b."text")`;

/**
 * Every BroadcastText id whose text in `lang` reads as `text` does, in the form a speaker of this
 * sex shows, lowest first. One text can sit under several ids, and they read alike.
 */
async function broadcastIdsFor(
  game: Game,
  q: Queryable,
  lang: Lang,
  text: string,
  gender: string,
): Promise<number[]> {
  const form = gender === "female" ? FEMALE_FORM : MALE_FORM;
  const { rows } = await q.query<{ id: number }>(
    `select b."broadcastTextId" as "id"
       from ${tableOf(game, "broadcast_text")} b
      where gossip_lang_readings(b."lang", b."text", b."text1") @> array[gossip_lang_key($1, $2)]
        and gossip_norm($2) = any(gossip_readings(${form}))
      order by 1`,
    [lang, text],
  );
  return rows.map((row) => row.id);
}

/**
 * A line in a broadcast form is one voice's, flavor included; any other line is a race and
 * gender's, whatever flavor its speakers agreed on.
 */
function sameVoice(lineId: string, voice: string): boolean {
  if (lineId.startsWith("f:")) return (followupVoice(lineId) ?? voice) === voice;
  const stem = lineId.slice(2).replace(/:[mf]$/, "");
  if (gossipStemRank(stem) !== 0) return true;
  return stem.slice(stem.indexOf("-") + 1) === voice;
}

/** Preferred first: a line named by its id, by its English, by another language's text. */
export const lineRank = (lineId: string) => (followupVoice(lineId) === null ? gossipStemRank(lineId.slice(2)) : 0);

/**
 * The moments of the lines `candidates` (a query yielding "lineId") names that this speaker's race
 * and gender say, preferred first: broadcast, English, localized.
 */
async function momentLines(
  game: Game,
  q: Queryable,
  candidates: string,
  params: unknown[],
  lang: Lang,
  speaker: GossipSpeaker,
): Promise<MomentLine[]> {
  const at = params.length;
  const { rows } = await q.query<MomentLine>(
    `with c as (${candidates}),
     m as (select distinct ${momentSql(`"lineId"`)} as "moment" from c)
     select l."lineId", l."hasEnglish", l."hasLang", s."speaks"
       from m
       join lateral (
         select bool_or(s."npcType" = $${at + 2} and s."npcId" = $${at + 3}) as "speaks"
           from ${tableOf(game, "quest_line_speaker")} s
          where ${answersQuestMomentSql(`s."lineId"`, `m."moment"`)}
            and s."race" = $${at + 4} and s."gender" = $${at + 5}
         having count(*) > 0
       ) s on true
       -- A line merged into another keeps its speakers and ids, and has no current row.
       join lateral (
         select (array_agg(l."lineId" order by l."lang" <> '${BASE_LANG}', l."lang" <> $${at + 1}, l."lineId"))[1] as "lineId",
                bool_or(l."lang" = '${BASE_LANG}') as "hasEnglish", bool_or(l."lang" = $${at + 1}) as "hasLang"
           from ${tableOf(game, "quest_line")} l
          where ${answersQuestMomentSql(`l."lineId"`, `m."moment"`)} and l."isCurrent"
         having count(*) > 0
       ) l on true`,
    [...params, lang, speaker.npcType, speaker.npcId, speaker.race, speaker.gender],
  );
  return rows
    .filter((row) => sameVoice(row.lineId, speaker.voice))
    .sort(
      (a, b) =>
        lineRank(a.lineId) - lineRank(b.lineId) ||
        a.lineId.localeCompare(b.lineId),
    );
}

/**
 * Lines whose text in `lang` (localeText: what that client shows) reads as `text`. An earlier version
 * counts only while no later one has a client text: a live version can lack its own, but one a later
 * text replaced can be another line's.
 */
export function linesByText(game: Game, q: Queryable, lang: Lang, text: string, speaker: GossipSpeaker) {
  return momentLines(
    game,
    q,
    `select l."lineId" from ${tableOf(game, "quest_line")} l
      where l."lang" = $1 and l."source" = 'gossip' and gossip_norm(coalesce(l."localeText", '')) = gossip_norm($2)
        and (l."isCurrent" or not exists (
          select 1 from ${tableOf(game, "quest_line")} n
           where n."lineId" = l."lineId" and n."variant" = l."variant" and n."lang" = l."lang"
             and n."version" > l."version" and n."localeText" is not null))`,
    [lang, text],
    lang,
    speaker,
  );
}

/** English's rows have no client text of their own, only the template. */
function followupsByText(game: Game, q: Queryable, lang: Lang, text: string, speaker: GossipSpeaker) {
  return momentLines(
    game,
    q,
    `select l."lineId" from ${tableOf(game, "quest_line")} l
      where l."lang" = $1 and l."isCurrent" and ${spokenSourceSql(`l."source"`, "true")}
        and gossip_norm($2) = any(gossip_readings(${lang === BASE_LANG ? `l."originalText"` : `coalesce(l."localeText", l."text")`}))`,
    [lang, text],
    lang,
    speaker,
  );
}

/** Greetings that speak a BroadcastText id. */
export function linesByBroadcast(game: Game, q: Queryable, broadcastTextId: number, lang: Lang, speaker: GossipSpeaker) {
  return momentLines(
    game,
    q,
    `select "lineId" from ${tableOf(game, "gossip_broadcast")} where "broadcastTextId" = $1 and "lineId" like 'g:%'`,
    [broadcastTextId],
    lang,
    speaker,
  );
}

/** Chat lines that speak any of these BroadcastText ids, by their own id or by a link. */
function followupsByBroadcast(game: Game, q: Queryable, ids: number[], lang: Lang, speaker: GossipSpeaker) {
  return momentLines(
    game,
    q,
    `select unnest($1::text[]) as "lineId"
     union all
     select "lineId" from ${tableOf(game, "gossip_broadcast")} where "broadcastTextId" = any($2::int[]) and "lineId" like 'f:%'`,
    [ids.map((id) => broadcastFollowupLineId(id, speaker.voice)), ids],
    lang,
    speaker,
  );
}

/** What a contribution in `lang` writes onto a line of its moment, whose identity is `identity`. */
function planFor(line: MomentLine, lang: Lang, broadcastTextId: number | null, identity: LineIdentity): GossipPlan {
  const { lineId } = line;
  if (lang === BASE_LANG || line.hasLang) {
    if (lang === BASE_LANG && !line.hasEnglish) {
      return { kind: "line", identity, broadcastTextId };
    }
    return line.speaks
      ? { kind: "exists", lineId, broadcastTextId }
      : { kind: "speaker", lineId, broadcastTextId };
  }
  if (line.hasEnglish) return { kind: "translation", lineId, addSpeaker: !line.speaks, broadcastTextId };
  return { kind: "line", identity, broadcastTextId };
}

/**
 * The moment a line the tables have is one of, under the plain id and file. NPC chat heard after a
 * quest is that quest's follow-up in the language it was sent in: listed as chat, it would miss the
 * addon's FollowupText, and only English chat is matched without it.
 */
export async function spokenIdentity(
  game: Game,
  q: Queryable,
  lineId: string,
  followup: FollowupQuest | null = null,
): Promise<LineIdentity> {
  const moment = momentOf(lineId);
  if (!moment.startsWith("f:")) {
    return { source: "gossip", lineId: moment, fileName: moment.slice(2), questId: null, questTitle: null };
  }
  // A translation is listed by its own row's source and quest, and an `f:` id says neither.
  const { rows } = await q.query<Pick<LineIdentity, "source" | "questId" | "questTitle">>(
    `select "source", "questId", "questTitle" from ${tableOf(game, "quest_line")}
      where ${answersQuestMomentSql(`"lineId"`, "$1")} and "isCurrent"
      order by "lang" = $2 desc, "lineId" limit 1`,
    [moment, BASE_LANG],
  );
  let listed = rows[0] ?? { source: "followup", questId: null, questTitle: null };
  if (followup && listed.source === "chatter") listed = { source: "followup", ...followup };
  return { ...listed, lineId: moment, fileName: followupFileName(moment) };
}

/** A new line's identity: by id when it is known, else by its own text. */
export function mintedIdentity(
  lang: Lang,
  text: string,
  speaker: GossipSpeaker,
  broadcastTextId: number | null,
  followup: FollowupQuest | null = null,
): LineIdentity {
  const hash = gossipHash(text, speaker.race, speaker.gender);
  if (followup) {
    const lineId =
      broadcastTextId !== null
        ? broadcastFollowupLineId(broadcastTextId, speaker.voice)
        : followupLineId(lang === BASE_LANG ? hash : localizedGossipStem(lang, hash));
    return { source: "followup", lineId, fileName: followupFileName(lineId), ...followup };
  }
  const stem =
    broadcastTextId !== null
      ? broadcastGossipStem(broadcastTextId, speaker.voice)
      : lang === BASE_LANG
        ? hash
        : localizedGossipStem(lang, hash);
  return { source: "gossip", lineId: gossipLineId(stem), fileName: stem, questId: null, questTitle: null };
}

/**
 * Steps 2 and 3 for any language, and step 1 for one other than English (English's is the
 * catalogue's, in accept.ts). Read-only: what it says is written by accept.ts.
 */
export async function resolveGossip(
  game: Game,
  lang: Lang,
  text: string,
  speaker: GossipSpeaker,
  options: { client?: Queryable; skipText?: boolean; followup?: FollowupQuest | null } = {},
): Promise<GossipPlan> {
  const q = options.client ?? db();
  const followup = options.followup ?? null;
  const plan = async (line: MomentLine, broadcastTextId: number | null) =>
    planFor(line, lang, broadcastTextId, await spokenIdentity(game, q, line.lineId, followup));
  if (!options.skipText) {
    const [same] = await (followup ? followupsByText : linesByText)(game, q, lang, text, speaker);
    if (same) return plan(same, null);
  }
  const ids = await broadcastIdsFor(game, q, lang, text, speaker.gender);
  if (followup) {
    const [line] = ids.length ? await followupsByBroadcast(game, q, ids, lang, speaker) : [];
    // The line's own id or its link already names the BroadcastText id.
    if (line) return plan(line, null);
    return { kind: "line", identity: mintedIdentity(lang, text, speaker, ids[0] ?? null, followup), broadcastTextId: null };
  }
  const broadcastTextId = ids[0] ?? null;
  if (broadcastTextId !== null) {
    const [line] = await linesByBroadcast(game, q, broadcastTextId, lang, speaker);
    if (line) return plan(line, broadcastTextId);
  }
  return { kind: "line", identity: mintedIdentity(lang, text, speaker, broadcastTextId), broadcastTextId };
}

/**
 * Files a moment's rows in `langs`, or in every language but English, as translations of the English
 * it just got. A row written before there was any holds its own words as its original, and the
 * exports drop a translation of other English than the current one.
 */
export async function translateNewEnglish(
  game: Game,
  q: Queryable,
  moment: string,
  langs: string[] | null = null,
): Promise<void> {
  await q.query(
    `update ${tableOf(game, "quest_line")} l
        set "originalText" = (select e."originalText" from ${tableOf(game, "quest_line")} e
                               where ${answersQuestMomentSql(`e."lineId"`, "$1")} and e."lang" = $2 and e."isCurrent"
                               order by e."lineId" <> l."lineId", length(e."lineId"), e."lineId" desc limit 1)
      where ${answersQuestMomentSql(`l."lineId"`, "$1")} and l."lang" <> $2 and ($3::text[] is null or l."lang" = any($3))`,
    [moment, BASE_LANG, langs],
  );
}

/** Record that a line speaks an id, found by its words. */
export async function recordBroadcast(
  game: Game,
  q: Queryable,
  lineId: string,
  broadcastTextId: number | null,
): Promise<void> {
  if (broadcastTextId === null) return;
  await q.query(
    `insert into ${tableOf(game, "gossip_broadcast")} ("lineId", "broadcastTextId", "matchedBy")
     values ($1, $2, 'text') on conflict do nothing`,
    [lineId, broadcastTextId],
  );
}
