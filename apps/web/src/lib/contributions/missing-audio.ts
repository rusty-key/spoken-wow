/**
 * Lines the corpus has but a player's pack could not voice.
 *
 * The addon gathers a line exactly when the installed pack has no sound for it, so a gathered
 * envelope the corpus already knows is one a player heard in silence. There is nothing to
 * triage, so it is not stored as a contribution; it is counted here instead, once per line, pack
 * language and install, whenever it arrives with an install id: the Spoken Manager's, when its
 * player turned Sharing on, or the browser's own from a Contribute link (browser-install.ts). Ranked by installs, that is which lines to voice next,
 * and which players are only behind on their pack.
 *
 * Server-side only: it writes.
 */
import { audioRelPath } from "@/lib/audio";
import type { CorpusLine } from "@/lib/corpus";
import { db, queryIn } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { memoOn } from "@/lib/memo";
import { corpus, isCorpusEmpty } from "@/lib/quests/catalogue";
import { liveQuestTakes } from "@/lib/quests/live-takes";
import { matchingLines } from "@/lib/search";
import { tableOf } from "@/lib/tables";
import { gameOf, ownerOrAll } from "@/lib/teams/store";
import { loadRoster } from "@/lib/voices/roster-store";

import type { Submission } from "./contributions";
import type { LineState } from "./known";
import { baseLineId } from "./naming";

/** Per install, beside the per-IP allowance; the manager backs off on a 429 from either. */
export const INSTALL_UPLOADS_PER_HOUR = 4;

export type MissingAudioHit = { lineId: string; packLang: string; packVersion: string | null };

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The install id a manager sent, or null: a bad one is ignored, never a reason to refuse the file. */
export function installIdFrom(value: unknown): string | null {
  return typeof value === "string" && UUID_V4.test(value) ? value.toLowerCase() : null;
}

/**
 * The hit a submission counts as, or null where the corpus lacks the line, the words were filed
 * under the wrong quest (the player heard that line), or no pack language the site serves is named.
 * `pack` is the language the player hears (BaseFields in each module's Contribute.lua),
 * `packVersion` that pack's .toc version or "none".
 */
export async function hitFrom(submission: Submission, state: LineState | undefined): Promise<MissingAudioHit | null> {
  if (state?.kind !== "known" || state.misfiled) return null;
  const packLang = submission.meta.pack;
  // Read from the table where this process does not know it yet: a team's language is a row.
  if (!(await knownLang(packLang))) return null;
  const version = submission.meta.packVersion;
  const packVersion = version && /^[\w.+-]{1,32}$/.test(version) ? version : null;
  return { lineId: state.lineId, packLang, packVersion };
}

/** One row per line, language and install; a repeat moves lastSeen and takes the newer version. */
export async function recordMissingAudio(
  game: Game,
  installId: string,
  hits: readonly MissingAudioHit[],
): Promise<void> {
  // Deduped first: one statement may not touch the same row twice.
  const unique = new Map<string, MissingAudioHit>();
  for (const hit of hits) unique.set(`${hit.lineId}\u0000${hit.packLang}`, hit);
  if (unique.size === 0) return;
  const rows = [...unique.values()];
  await db().query(
    `insert into ${tableOf(game, "missing_audio_hit")} ("lineId", "packLang", "packVersion", "installId")
     select h."lineId", h."packLang", h."packVersion", $4::uuid
       from unnest($1::text[], $2::text[], $3::text[]) as h ("lineId", "packLang", "packVersion")
     on conflict ("packLang", "lineId", "installId")
     do update set "lastSeen" = now(), "packVersion" = excluded."packVersion"`,
    [rows.map((row) => row.lineId), rows.map((row) => row.packLang), rows.map((row) => row.packVersion), installId],
  );
}

export type MissingAudioRow = {
  lineId: string;
  installs: number;
  lastSeen: string;
  /** Every version the players reported; "none" is a player with no pack for the language. */
  packVersions: string[];
  /** The line's words, in the pack's language where the corpus has them, else English. */
  text: string | null;
  /** Every voice that can be generated has a current take: the players' packs are what is behind. */
  voiced: boolean;
};

/** Rows the page shows: the head of the list is what to voice next, the tail can wait. */
export const RANKING_LIMIT = 200;

const hiddenKey = Symbol.for("spoken.quests-hidden-by-default");

/**
 * Every line id in `lang` none of whose rows the explorer's filters show by default, under its
 * own id and the id of the line it is a voice of: other clients' lines (TBC Anniversary, the
 * legacy clients, retail: lib/quests/line-client.ts). Read off the search itself, so the ranking
 * cannot drift from the explorer's defaults. Ignored lines stay in: the search drops those only
 * when handed the ignore list, which moves without the catalogue. Rebuilt with the catalogue.
 */
async function hiddenByDefaultLineIds(lang: Lang): Promise<ReadonlySet<string>> {
  const quests = await corpus(lang);
  return memoOn(hiddenKey, quests.lines, () => {
    const shown = new Set(matchingLines(quests, new Set()).map((line) => line.lineId));
    const hidden = new Map<string, boolean>();
    for (const line of quests.lines) {
      const out = !shown.has(line.lineId);
      for (const id of new Set([line.lineId, baseLineId(line.lineId)])) hidden.set(id, (hidden.get(id) ?? true) && out);
    }
    return new Set([...hidden].filter(([, all]) => all).map(([id]) => id));
  });
}

/** The lines the ranking leaves out, as the explorer hides them by default. None for a language with no catalogue. */
async function hiddenLines(packLang: string): Promise<string[]> {
  if (!(await knownLang(packLang))) return [];
  try {
    return [...(await hiddenByDefaultLineIds(packLang))];
  } catch (error) {
    if (isCorpusEmpty(error)) return [];
    throw error;
  }
}

/**
 * By file, not the take's lineId: a take in another voice carries `{lineId}~{voice}`, and one in a
 * voice no NPC has any more stays live. The catalogue lists no books, so theirs keep the lineId answer.
 */
async function voicedByFile(packLang: string, rows: MissingAudioRow[]): Promise<MissingAudioRow[]> {
  if (rows.length === 0 || !(await knownLang(packLang))) return rows;
  try {
    const [quests, roster, { voiced }] = await Promise.all([corpus(packLang), loadRoster(packLang), liveQuestTakes(packLang)]);
    // Not skipReason: a model slot's row may carry none, and English's "no-voice" marks every speaker
    // of the line. A row with no race keeps the voice it was written with, which the roster may read.
    const hasVoice = (line: CorpusLine) => line.race !== "" && roster.isRead(line.voice);
    const linesOf = new Map<string, CorpusLine[]>(rows.map((row) => [row.lineId, []]));
    for (const line of quests.lines) linesOf.get(baseLineId(line.lineId))?.push(line);
    return rows.map((row) => {
      const lines = linesOf.get(row.lineId) ?? [];
      if (lines.length === 0) return row;
      // Nothing can generate a file for a speaker with no voice, so it must not hold back the others.
      const voiceable = lines.filter(hasVoice);
      const needed = voiceable.length > 0 ? voiceable : lines;
      return { ...row, voiced: needed.every((line) => voiced.has(audioRelPath(line))) };
    });
  } catch (error) {
    if (isCorpusEmpty(error)) return rows;
    throw error;
  }
}

/** The lines of one pack language, most players first, leaving out what the explorer hides by default. */
export async function missingAudioRanking(packLang: string): Promise<MissingAudioRow[]> {
  const game = await gameOf(packLang as Lang);
  const hidden = await hiddenLines(packLang);
  // As the language's team, for the takes "voiced" reads. The hits are shared, so a language
  // nobody owns still lists them, all unvoiced.
  const rows = await queryIn<MissingAudioRow>(
    await ownerOrAll(packLang as Lang),
    `with ranked as (
       select "lineId", count(*)::int as "installs", max("lastSeen") as "lastSeen",
              array_remove(array_agg(distinct "packVersion"), null) as "packVersions"
         from ${tableOf(game, "missing_audio_hit")}
        where "packLang" = $1 and not ("lineId" = any($4::text[]))
        group by "lineId"
        order by count(*) desc, max("lastSeen") desc, "lineId"
        limit $2
     )
     select r."lineId", r."installs", r."lastSeen"::text as "lastSeen", r."packVersions",
            coalesce(
              (select coalesce(q."localeText", q."text") from ${tableOf(game, "quest_line")} q
                where q."lineId" = r."lineId" and q."isCurrent" and q."lang" in ($1, $3)
                order by q."lang" = $1 desc, q."variant" limit 1),
              (select b."text" from ${tableOf(game, "book_line")} b
                where b."lineId" = r."lineId" and b."isCurrent" and b."lang" in ($1, $3)
                order by b."lang" = $1 desc limit 1)
            ) as "text",
            -- "source" first, so take_line_idx is used; gossip lines are takes of quests.
            exists (select 1 from "take" t
                     where t."source" in ('quests', 'readables') and t."lang" = $1
                       and t."lineId" = r."lineId" and t."isCurrent") as "voiced"
       from ranked r
      order by r."installs" desc, r."lastSeen" desc, r."lineId"`,
    [packLang, RANKING_LIMIT, BASE_LANG, hidden],
  );
  return voicedByFile(packLang, rows);
}
