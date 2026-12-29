/**
 * Voicing one line read whole by one voice: places, readables and bosses by the narrator, and a
 * bark by its type's own.
 *
 * How a line is found, and whether it can be voiced at all, stays in its section.
 *
 * The result is a RegenerateResult rather than an exception because the worker decides
 * what to do next from `kind` and `fatal`: running out of credits fails every remaining
 * line identically and stops the batch, while one line that cannot be voiced is one line.
 *
 * THE REQUEST ITSELF IS the Speaker's (./speakers), the same one quests narrates through.
 *
 * The narrator is the `narrator-male` slot on /voices, resolved by name against the account
 * the request is spending from, the same entry that narrates quest stage directions. The model
 * and settings are the collaborator's own and the lexicon the language's.
 */
import { BASE_LANG } from "@/lib/lang";
import "server-only";

import { commitTake } from "@/lib/takes/commit";
import { durationOf } from "@/lib/places/tools";

import { busy, failure, type Failure } from "./errors";
import { BUSY, withTakeLock, withTakeLocks } from "./lock";
import { NARRATOR_VOICE } from "./narration";
import { CUT_FORMAT, cutPages, joinPages, pageStarts } from "./page-cuts";
import { PROVIDER_NAME, TIMES_WORDS } from "./providers";
import type { RegenerateResult } from "./regenerate";
import type { Speaker, Spoken } from "./speakers/speaker";
import { timesFor } from "./word-times";
import type { Lang } from "@/lib/lang";
import type { Source } from "@/lib/sections";

/** What a section hands over once it has found a line and decided it can be voiced. */
export type NarratedLine = {
  /** The id the caller asked for, echoed in the result. */
  lineId: string;
  file: string;
  /** The text as it will be spoken, after the pronunciation rules. */
  spoken: string;
  /** The text as the addon shows it, which the take's word times are counted against. */
  shown: string;
  /** The section's hash of `spoken`, which staleness compares against. */
  hash: string;
  /** Who reads it, recorded on the take; the narrator, unrecorded, by default. */
  voice?: string;
};

/** Anything thrown on the way to a take is reported as a failure, never let out. */
function asFailure(error: unknown) {
  return failure("upstream", error instanceof Error ? error.message : String(error));
}

export async function regenerateNarrated(
  source: Source,
  line: NarratedLine,
  createdBy: string,
  options: {
    speaker: Speaker;
    lang?: Lang;
    batchId?: string;
    measure?: (clip: string) => Promise<number | null>;
  },
): Promise<RegenerateResult> {
  const lang = options.lang ?? BASE_LANG;
  const { speaker } = options;
  const voice = line.voice ?? NARRATOR_VOICE;

  // Each language has its own narrator, like every other voice.
  const voices = await speaker.voices(lang);
  const voiceId = voices.ids.get(voice);
  if (!voiceId) {
    return {
      ok: false,
      failure: failure(
        "voice-missing",
        `${speaker.missing(voice)} on this account. ` +
          `Create it on /voices before generating ${source} lines.`,
      ),
    };
  }

  // Held across the request, not just the write: two requests for one line must not both
  // spend credits, and a restore must not interleave with the commit.
  const outcome = await withTakeLock(source, line.file, async (): Promise<RegenerateResult> => {
    // Caught because the settings and lexicon are read in here, and a database that will
    // not answer is one line's failure for the worker to weigh, not an exception.
    let speech: Spoken;
    try {
      speech = await speaker.speak({
        turns: [{ text: line.spoken, voiceId }],
        lang,
        dialogue: false,
      });
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }
    if (!speech.ok) return { ok: false, failure: speech.failure };
    // Already trimmed of its lead-in: what is written here is what the addon plays.
    const { audio, credits, costUsd, made } = speech;

    try {
      const committed = await commitTake(
        source,
        line.file,
        audio,
        {
          lineId: line.lineId,
          voice: line.voice,
          voiceId,
          modelId: made.modelId,
          outputFormat: made.outputFormat,
          // Unlike an imported take, this one knows exactly what it was made with, so a
          // version that sounded right can be reproduced after the settings have moved on.
          settings: made.settings,
          characters: line.spoken.length,
          credits,
          provider: speaker.provider,
          costUsd,
          spokenHash: line.hash,
          dictionaryId: made.dictionaryId,
          dictionaryVersion: made.dictionaryVersion,
          leadIn: speech.leadIn,
          leadInSec: speech.leadInSec,
          createdBy,
          wordTimes: timesFor(line.shown, speech.words),
          shownText: line.shown,
        },
        { lang, measure: options.measure ?? durationOf, batchId: options.batchId },
      );

      return {
        ok: true,
        lineId: line.lineId,
        file: line.file,
        version: committed.version,
        bytes: committed.bytes,
        characters: line.spoken.length,
        credits,
        costUsd,
        voice,
        voiceId,
        dictionaryVersion: made.dictionaryVersion,
        spokenText: line.spoken,
        // Nothing else plays this file: every line has its own, which is the whole
        // difference from a quests gossip file named after its text.
        sharedWith: 0,
      };
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }
  }, lang);

  return outcome === BUSY ? { ok: false, failure: busy(line.file) } : outcome;
}

/** A book read whole: every page's new version, and what the one request cost. */
export type TogetherResult =
  | {
      ok: true;
      pages: { lineId: string; version: number }[];
      credits: number | null;
      costUsd: number | null;
    }
  | { ok: false; failure: Failure };

/** `total` shared out by length, in whole numbers that add up to it. */
export function shareOut(total: number, lengths: readonly number[]): number[] {
  const all = lengths.reduce((sum, length) => sum + length, 0);
  let length = 0;
  let given = 0;
  return lengths.map((own) => {
    length += own;
    const share = Math.round((total * length) / all) - given;
    given += share;
    return share;
  });
}

/**
 * Several lines read by the narrator in one request, then cut into a take each, so the voice does
 * not start over at every page.
 *
 * Every page is cut before any is stored, so a reading that cannot be cut replaces nothing.
 * `pause` is what goes between two pages where the first ends its sentence.
 */
export async function regenerateTogether(
  source: Source,
  lines: readonly NarratedLine[],
  pause: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang },
): Promise<TogetherResult> {
  const lang = options.lang ?? BASE_LANG;
  const { speaker } = options;
  if (!TIMES_WORDS[speaker.provider]) {
    return {
      ok: false,
      failure: failure(
        "bad-request",
        `${PROVIDER_NAME[speaker.provider]} does not say when each word starts, so a whole book cannot be cut ` +
          "into its pages. Regenerate the pages one by one.",
      ),
    };
  }

  const voices = await speaker.voices(lang);
  const voiceId = voices.ids.get(NARRATOR_VOICE);
  if (!voiceId) {
    return {
      ok: false,
      failure: failure(
        "voice-missing",
        `${speaker.missing(NARRATOR_VOICE)} on this account. Create it on /voices before generating ${source} lines.`,
      ),
    };
  }

  const texts = lines.map((line) => line.spoken);
  const work = async (): Promise<TogetherResult> => {
    try {
      const speech = await speaker.speak({
        turns: [{ text: joinPages(texts, pause), voiceId }],
        lang,
        dialogue: false,
      });
      if (!speech.ok) return { ok: false, failure: speech.failure };

      const starts = speech.words && pageStarts(texts, speech.words);
      if (!speech.words || !starts) {
        return {
          ok: false,
          failure: failure(
            "upstream",
            `${PROVIDER_NAME[speaker.provider]} read the book, but its word times do not show where every page ` +
              "starts, so no page was changed. Try again, or regenerate the pages one by one.",
          ),
        };
      }
      const cut = await cutPages(speech.audio, speech.words, starts);
      const lengths = texts.map((text) => text.length);
      const all = lengths.reduce((sum, length) => sum + length, 0);
      const credits = speech.credits === null ? null : shareOut(speech.credits, lengths);

      const pages: { lineId: string; version: number }[] = [];
      for (const [i, line] of lines.entries()) {
        const committed = await commitTake(
          source,
          line.file,
          cut[i].audio,
          {
            lineId: line.lineId,
            voiceId,
            modelId: speech.made.modelId,
            outputFormat: lines.length > 1 ? CUT_FORMAT : speech.made.outputFormat,
            settings: speech.made.settings,
            characters: lengths[i],
            credits: credits && credits[i],
            provider: speaker.provider,
            costUsd: speech.costUsd === null ? null : (speech.costUsd * lengths[i]) / all,
            spokenHash: line.hash,
            dictionaryId: speech.made.dictionaryId,
            dictionaryVersion: speech.made.dictionaryVersion,
            // Only the first page had one to cut.
            leadIn: i === 0 && speech.leadIn,
            leadInSec: i === 0 ? speech.leadInSec : null,
            createdBy,
            wordTimes: timesFor(line.shown, cut[i].words),
            shownText: line.shown,
          },
          { lang, measure: durationOf },
        );
        pages.push({ lineId: line.lineId, version: committed.version });
      }
      return { ok: true, pages, credits: speech.credits, costUsd: speech.costUsd };
    } catch (error) {
      return { ok: false, failure: asFailure(error) };
    }
  };

  const outcome = await withTakeLocks(source, lines.map((line) => line.file), work, lang);
  return outcome === BUSY ? { ok: false, failure: busy("a page of this book") } : outcome;
}
