/**
 * TypeScript mirror of pipelines/quests/tts_cli/naming.py, for the one place this app must
 * mint a line id and file name itself: writing an accepted contribution into the quest tables
 * (accept.ts).
 *
 * THE TWO MUST AGREE EXACTLY -- naming.py's own docstring says a filename off by one
 * character addresses a file the addon can never find, and fails silently. The same drift
 * hazard AGENTS.md documents for addons/Spoken_Readables/Checksum.lua: two independent
 * implementations of one frozen format, pinned together by tests on both sides rather than
 * shared code, because one is Python and the other TypeScript.
 *
 * naming.py's `:{m|f}` suffix exists for a text that branches on the player's gender (`$G`).
 * Each language decides it from its own text (playerGenderForms), so one moment can be a
 * plain line in one language and two in another.
 * naming.py's `:w{n}` is another wording of a moment, a line of its own.
 */
import { createHash } from "node:crypto";

import { newVoiceName } from "@/lib/voices/roster";

export type QuestEvent = "accept" | "progress" | "complete";

export const QUEST_EVENTS: readonly QuestEvent[] = ["accept", "progress", "complete"];

/** E.g. 'n:557779:orc-female-standard': the game clip and the NPC type reading it. */
export function barkLineId(gameFile: number, race: string, gender: string, flavor: string | null): string {
  return `n:${gameFile}:${newVoiceName(race, gender, flavor)}`;
}

/** Whether a line id is a bark's, whose takes are quests takes with no quest_line row. */
export function isBarkLineId(lineId: string): boolean {
  return lineId.startsWith("n:");
}

export type BarkKey = { gameFile: number; race: string; gender: string; flavor: string | null };

/** The game file and type an `n:` id names, or null for any other id. */
export function parseBarkLineId(lineId: string): BarkKey | null {
  const match = /^n:(-?\d+):([a-z0-9]+)-(male|female)(?:-([a-z0-9]+))?$/.exec(lineId);
  return match ? { gameFile: Number(match[1]), race: match[2], gender: match[3], flavor: match[4] ?? null } : null;
}

/** newVoiceName in SQL, of a row that has a race. */
export function barkTypeSql(alias: string): string {
  return `concat_ws('-', ${alias}."race", ${alias}."gender", ${alias}."flavor")`;
}

/** barkLineId in SQL; `alias` is an npc_bark row. The two formats must match. */
export function barkLineIdSql(alias: string): string {
  return `'n:' || ${alias}."gameFile" || ':' || ${barkTypeSql(alias)}`;
}

/** Named after the voice rather than the type; the `n` keeps it apart from a follow-up's. */
export function barkFileName(gameFile: number, voice: string): string {
  return `n${gameFile}-${voice}`;
}

/** md5(originalText + race + gender), unprefixed -- get_hash/templateText_race_gender_hash. */
export function gossipHash(originalText: string, race: string, gender: string): string {
  return createHash("md5").update(originalText + race + gender).digest("hex");
}

export function questLineId(questId: number, event: QuestEvent): string {
  return `q:${questId}:${event}`;
}

/**
 * Whether a line id answers a quest moment (`q:{questId}:{event}`), in any of its forms: the bare
 * id, or naming.py's per-player-gender `:m`/`:f` variants. A contribution names a quest and a
 * moment and nothing finer, so "is this line already there?" is asked by quest id and moment
 * alone -- tables that only carry the gendered variants still have the line.
 */
export function answersQuestMoment(lineId: string, momentId: string): boolean {
  return lineId === momentId || lineId.startsWith(`${momentId}:`);
}

/** A line id without its `:m`/`:f` player-gender suffix: the moment its forms share in every language. */
export function momentOf(lineId: string): string {
  return lineId.replace(/:[mf]$/, "");
}

/** What line_client (migration 0180) files a line under: its quest, or the greeting itself. */
export function lineClientSubject({ questId, lineId }: { questId: number; lineId?: string } | { questId: null; lineId: string }): string {
  return questId === null ? momentOf(lineId) : `q:${questId}`;
}

/** momentOf in SQL, for a `lineId` column. */
export function momentSql(column: string): string {
  return `regexp_replace(${column}, ':[mf]$', '')`;
}

/**
 * The lines a language's text makes of a moment: one, or one per player gender where the text
 * branches on `$G`. The plain form is what an ungendered language plays to every player; the
 * addon tries the player's `m-`/`f-` file first and falls back to the plain one.
 */
export function playerGenderForms(
  moment: string,
  fileName: string,
  gendered: boolean,
): { lineId: string; fileName: string; playerGender: "m" | "f" | null }[] {
  if (!gendered) return [{ lineId: moment, fileName, playerGender: null }];
  return (["m", "f"] as const).map((g) => ({ lineId: `${moment}:${g}`, fileName: `${g}-${fileName}`, playerGender: g }));
}

/**
 * answersQuestMoment in SQL, for a `lineId` column and a moment expression. Three exact ids
 * rather than a `like` prefix, so Postgres can look them up in quest_line's lineId indexes.
 */
export function answersQuestMomentSql(column: string, moment: string): string {
  return `${column} = any(array[${moment}, ${moment} || ':m', ${moment} || ':f'])`;
}

/** naming.py's quest_wording_line_id: another wording of a moment, n from 1. */
export function questWordingLineId(questId: number, event: QuestEvent, n: number): string {
  return `${questLineId(questId, event)}:w${n}`;
}

/** naming.py's quest_wording_file_name, before any player-gender prefix. */
export function questWordingFileName(questId: number, event: QuestEvent, n: number): string {
  return `${questFileName(questId, event)}-w${n}`;
}

/**
 * Every line of a quest moment (`q:{questId}:{event}`) in SQL, each wording in any player-gender
 * form: a quest line's id is its quest and event, which the row carries as `questId` and
 * `source`, and the quest id is what quest_line is indexed on.
 */
export function wordingsOfMomentSql(questIdColumn: string, sourceColumn: string, moment: string): string {
  return `${questIdColumn} = split_part(${moment}, ':', 2)::int and ${sourceColumn} = split_part(${moment}, ':', 3)`;
}

export function questFileName(questId: number, event: QuestEvent): string {
  return `${questId}-${event}`;
}

export function gossipLineId(hash: string): string {
  return `g:${hash}`;
}

/** filename_for_row's gossip branch: the bare hash, unprefixed. */
export function gossipFileName(hash: string): string {
  return hash;
}

/** broadcast_gossip_stem: a gossip line minted from its BroadcastText id and whole voice. */
export function broadcastGossipStem(broadcastTextId: number, voice: string): string {
  return `b${broadcastTextId}-${voice}`;
}

/** localized_gossip_stem: a gossip line minted in a language with neither English nor an id. */
export function localizedGossipStem(lang: string, textHash: string): string {
  return `${lang}-${textHash}`;
}

/** naming.py's line_id_for_row for a follow-up: its BroadcastText id and whole voice. */
export function broadcastFollowupLineId(broadcastTextId: number, voice: string): string {
  return `f:${broadcastTextId}:${voice}`;
}

/** A follow-up with no BroadcastText id, named as a greeting is: an English hash, or localizedGossipStem. */
export function followupLineId(stem: string): string {
  return `f:${stem}`;
}

/**
 * naming.py's followup_stem_from_line_id: a follow-up's file before any player-gender prefix. The `f`
 * keeps one named after its text apart from a greeting of the same words, whose hash is the same.
 */
export function followupFileName(lineId: string): string {
  const name = momentOf(lineId).slice(2);
  return followupVoice(lineId) === null ? `f${name}` : name.replace(":", "-");
}

/** The voice a follow-up's id names, or null for one named after its text. */
export function followupVoice(lineId: string): string | null {
  return /^f:\d+:(.+)$/.exec(momentOf(lineId))?.[1] ?? null;
}

/**
 * followupVoice in SQL: whether a `lineId` column holds a chat line named by its BroadcastText id. Ten
 * digits at most, so an all-digit text hash with a player-gender suffix is not one.
 */
export function namedByIdSql(column: string): string {
  return `${column} ~ '^f:[0-9]{1,10}:'`;
}

/**
 * Whether a line is one a greeting can be, or with `followup` true, one a follow-up can be. NPC chat
 * counts as a follow-up's: it shares the ids, and the player's client cannot tell which it heard.
 */
export function spokenSourceSql(source: string, followup: string): string {
  return `${source} = any(case when ${followup} then array['followup', 'chatter'] else array['gossip'] end)`;
}

/** gossip_stem_rank: 0 broadcast, 1 English hash, 2 localized; the order one moment's stems are preferred in. */
export function gossipStemRank(stem: string): 0 | 1 | 2 {
  if (stem.startsWith("b") && stem.includes("-")) return 0;
  return stem.includes("-") ? 2 : 1;
}

/**
 * A line in one more voice than its file was made in, and that voice's file: naming.py's
 * variant_line_id and variant_file_name. The plain id keeps the voice its file was made in.
 */
export function variantLineId(lineId: string, voice: string): string {
  return `${lineId}~${voice}`;
}

export function variantFileName(fileName: string, voice: string): string {
  return `${fileName}-${voice}`;
}

/** The line a voice's line is of: naming.py's split_voice. Text and ignores are the line's. */
export function baseLineId(lineId: string): string {
  const at = lineId.indexOf("~");
  return at < 0 ? lineId : lineId.slice(0, at);
}

export type LineIdentity = {
  source: string;
  lineId: string;
  fileName: string;
  questId: number | null;
  questTitle: string | null;
};

/**
 * The lineId/fileName a quests contribution would resolve to, given a resolved race and
 * gender -- pure, so a read path (page.tsx, deciding whether "Add to explorer" still belongs
 * on an accepted row) can ask the same question accept.ts's prepareLine does without the DB
 * access prepareLine's own collision checks need. Null for the shapes prepareLine refuses as
 * "malformed": a quest event outside QUEST_EVENTS, or a gossip contribution with no text.
 *
 * Not the gossip collision check itself (accept.ts's own normaliseText comparison) -- that
 * decides whether a *fresh* hash collides with an *existing* corpus line despite differing
 * whitespace, which only matters when writing. This just answers "what id would this text
 * hash to", the same computation either side of that decision needs.
 */
export function lineIdentityFor(
  meta: Record<string, string>,
  text: string | null,
  race: string,
  gender: string,
): LineIdentity | null {
  const { quest, event, title } = meta;
  if (quest && event) {
    if (!(QUEST_EVENTS as readonly string[]).includes(event)) return null;
    const questId = Number(quest);
    const questEvent = event as QuestEvent;
    return {
      source: questEvent,
      lineId: questLineId(questId, questEvent),
      fileName: questFileName(questId, questEvent),
      questId,
      questTitle: title ?? null,
    };
  }

  if (!text) return null;
  const hash = gossipHash(text, race, gender);
  return {
    source: "gossip",
    lineId: gossipLineId(hash),
    fileName: gossipFileName(hash),
    questId: null,
    questTitle: null,
  };
}
