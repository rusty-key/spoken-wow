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

import { commitTake, type Committed } from "@/lib/takes/commit";
import { durationOf } from "@/lib/places/tools";

import { busy, failure, nothingToSay, type Failure } from "./errors";
import { BUSY, withTakeLock, withTakeLocks } from "./lock";
import { NARRATOR_VOICE } from "./narration";
import { cutPages, pageStarts } from "./page-cuts";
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

async function voiceFor(
  speaker: Speaker,
  voice: string,
  lang: Lang,
  source: Source,
): Promise<{ ok: true; voiceId: string } | { ok: false; failure: Failure }> {
  // Each language has its own narrator, like every other voice.
  const voiceId = (await speaker.voices(lang)).ids.get(voice);
  if (voiceId) return { ok: true, voiceId };
  return {
    ok: false,
    failure: failure(
      "voice-missing",
      `${speaker.missing(voice)} on this account. ` +
        `Create it on /voices before generating ${source} lines.`,
    ),
  };
}

type Speech = Extract<Spoken, { ok: true }>;

function keepTake(
  source: Source,
  line: NarratedLine,
  speech: Speech,
  options: {
    speaker: Speaker;
    voiceId: string;
    createdBy: string;
    lang: Lang;
    batchId?: string;
    measure?: (clip: string) => Promise<number | null>;
  },
): Promise<Committed> {
  const { made } = speech;
  return commitTake(
    source,
    line.file,
    // Already trimmed of its lead-in: what is written here is what the addon plays.
    speech.audio,
    {
      lineId: line.lineId,
      voice: line.voice,
      voiceId: options.voiceId,
      modelId: made.modelId,
      outputFormat: made.outputFormat,
      // Unlike an imported take, this one knows exactly what it was made with, so a
      // version that sounded right can be reproduced after the settings have moved on.
      settings: made.settings,
      characters: line.spoken.length,
      credits: speech.credits,
      provider: options.speaker.provider,
      costUsd: speech.costUsd,
      spokenHash: line.hash,
      dictionaryId: made.dictionaryId,
      dictionaryVersion: made.dictionaryVersion,
      leadIn: speech.leadIn,
      leadInSec: speech.leadInSec,
      createdBy: options.createdBy,
      wordTimes: timesFor(line.shown, speech.words),
      shownText: line.shown,
    },
    { lang: options.lang, measure: options.measure ?? durationOf, batchId: options.batchId },
  );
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

  if (!line.spoken.trim()) return { ok: false, failure: nothingToSay(speaker.provider) };

  const found = await voiceFor(speaker, voice, lang, source);
  if (!found.ok) return found;
  const { voiceId } = found;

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
    const { credits, costUsd, made } = speech;

    try {
      const committed = await keepTake(source, line, speech, {
        ...options,
        lang,
        voiceId,
        createdBy,
      });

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
 * Several lines read in one request and cut into a take each, so the voice does not start over at
 * every page. All are cut before any is stored, so a reading that cannot be cut replaces nothing.
 * `gaps` go between each line and the next.
 */
export async function regenerateTogether(
  source: Source,
  lines: readonly NarratedLine[],
  gaps: readonly string[],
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

  const found = await voiceFor(speaker, NARRATOR_VOICE, lang, source);
  if (!found.ok) return found;
  const { voiceId } = found;

  const texts = lines.map((line) => line.spoken);
  const work = async (): Promise<TogetherResult> => {
    try {
      const speech = await speaker.speak({
        turns: [{ text: texts.map((text, i) => text + (gaps[i] ?? "")).join(""), voiceId }],
        lang,
        dialogue: false,
        long: true,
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
        const { audio, words, outputFormat } = cut[i];
        const page: Speech = {
          ...speech,
          audio,
          words,
          credits: credits && credits[i],
          costUsd: speech.costUsd === null ? null : (speech.costUsd * lengths[i]) / all,
          // Only the first page had one to cut.
          leadIn: i === 0 && speech.leadIn,
          leadInSec: i === 0 ? speech.leadInSec : null,
          made: { ...speech.made, outputFormat: outputFormat ?? speech.made.outputFormat },
        };
        const committed = await keepTake(source, line, page, { speaker, lang, voiceId, createdBy });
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
