/** Measuring a take for its phrases, and saying one of them for a real race or class. */
import "server-only";

import { failure, type Failure } from "@/lib/generation/errors";
import { infill } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { keepDesignAudio } from "@/lib/voice-design/audio";
import { lineTake } from "@/lib/voice-design/sources";
import { transcribe, type FishOptions } from "@/lib/voices/fish";

import { decode, encodeFlac, encodeMp3, framesOf, patch, RATE, silencesOf, startsOf, wavOf } from "./audio";
import { planPhrases, type Phrase, type Plan, type Replaced } from "./phrases";
import type { InfillTake } from "./store";
import { classAlone, editsFor, joinAdjacent, placeholdersOf, spanOf, transcriptWith, wordsOf, type Edit, type Placeholder, type Reader, type Span } from "./words";

/** Every request for one variant. A stuck one would hold its place in the key's limit. */
const DEADLINE_MS = 90_000;

export type Measure = { durationSec: number } & ({ blocked: string } | ({ blocked: null } & Plan));

export type Said = Span & { from: number; to: number; words: string; seconds: number };

export type Made = {
  said: string;
  masterSha256: string;
  lengthSec: number;
  /** Each replaced span of the take, its words `from` up to `to`, and the new words and how long they are. */
  spans: Said[];
  /** Why a person should listen before it is approved, or null. */
  flag: string | null;
};

/** The words of a take each placeholder can change: "a traveler" can become "an orc". */
function replacedIn(shown: string, placeholders: readonly Placeholder[], times: readonly number[], starts: readonly number[], silences: [number, number][], duration: number): Replaced[] {
  const said = wordsOf(shown);
  return placeholders.map(({ word, kind }) => {
    const from = word > 0 && /^\W*an?$/i.test(said[word - 1]) ? word - 1 : word;
    return { from, to: word + 1, kind, start: starts[from], end: spanOf(word, times, starts, silences, duration).end };
  });
}

/** `sentences` are the joins of the pieces the pack ships the take in today. Spends nothing. */
export async function measureTake(take: InfillTake, sentences: readonly number[]): Promise<Measure> {
  const { line, shown, wordTimes: times } = take;
  const blocked = (reason: string): Measure => ({ durationSec: 0, blocked: reason });
  const placeholders = placeholdersOf(line.originalText, shown, line.playerGender);
  if (!placeholders) return blocked("The take says other words than the line does now.");
  if (!times) return blocked("The take has no word times.");
  const audio = await lineTake(line, BASE_LANG, take.version);
  if (!audio) return blocked("The take's audio was not kept.");
  const samples = await decode(audio);
  const duration = samples.length / RATE;
  if (times.some((time, i) => i > 0 && time < times[i - 1]) || times.at(-1)! >= duration) {
    return blocked("The take's word times do not fit its audio.");
  }
  const silences = await silencesOf(samples);
  const replaced = replacedIn(shown, placeholders, times, startsOf(samples, times), silences, duration);
  return { durationSec: duration, blocked: null, ...planPhrases({ replaced, times, silences, sentences, duration }) };
}

/** Characters a second, slower than any narrator here, so a slow one is not flagged. */
const PACE = 10;
const SHORTEST = 0.15;

function oddLength(words: string, seconds: number): string | null {
  if (seconds < SHORTEST) return `The new words last only ${seconds.toFixed(2)} s.`;
  if (seconds > 3 * Math.max(0.3, words.length / PACE)) return `The new words last ${seconds.toFixed(1)} s.`;
  return null;
}

const letters = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
/** What a transcript must hold. Skyborne is a word no transcriber knows, so its ending is not asked for. */
const heardAs = (value: string) => letters(value).replace(/skyborne$/, "skybor");

function misheard(heard: string, { race, class: own }: Reader): string | null {
  const missing = [race, own].filter((value) => value && !letters(heard).includes(heardAs(value)));
  return missing.length > 0 ? `Heard as “${heard}”, without “${missing.join("” or “")}”.` : null;
}

/**
 * `samples` with each edit of `transcript` said anew at its span, bought from the key in `options`:
 * with how long each now lasts, and the last answer as fish.audio gave it.
 */
export async function replaceWords(
  samples: Int16Array,
  transcript: string,
  edits: readonly Edit[],
  spans: readonly Span[],
  options: FishOptions,
  signal: AbortSignal,
): Promise<{ ok: true; samples: Int16Array; seconds: number[]; raw: Int16Array } | { ok: false; failure: Failure }> {
  let raw = samples;
  const seconds: number[] = [];
  // The last word first, so the times of the words before it still hold.
  for (let i = edits.length - 1; i >= 0; i--) {
    const frames = framesOf(spans[i], samples.length);
    const answer = await infill({ audio: wavOf(samples), transcript: transcriptWith(transcript, edits, i), ...frames, signal }, options);
    if (!answer.ok) return answer;
    try {
      const before = samples.length;
      raw = await decode(answer.audio);
      samples = patch(samples, raw, frames);
      seconds[i] = spans[i].end - spans[i].start + (samples.length - before) / RATE;
    } catch (error) {
      console.error("infill: unusable answer", error);
      return { ok: false, failure: failure("upstream", "fish.audio answered with audio that cannot be used. It may still have charged for it.") };
    }
  }
  return { ok: true, samples, seconds, raw };
}

/** `phrase` of the take said for `reader`, bought from the key in `options`. */
export async function makeVariant(
  take: InfillTake,
  phrase: Phrase,
  reader: Reader,
  options: FishOptions,
): Promise<{ ok: true; made: Made } | { ok: false; failure: Failure }> {
  const stopped = (reason: string) => ({ ok: false as const, failure: failure("bad-request", reason) });
  const { line, shown, wordTimes: times } = take;
  const placeholders = placeholdersOf(line.originalText, shown, line.playerGender);
  const inPhrase = placeholders && phrase.placeholders.map((i) => placeholders[i]);
  const own = inPhrase && (reader.class && !reader.race ? classAlone(inPhrase) : inPhrase);
  const audio = await lineTake(line, BASE_LANG, take.version);
  const wanted = own && editsFor(shown, own, reader);
  if (!times || !own || !wanted || !audio) return stopped("The take no longer matches its line. Measure it again.");

  const whole = await decode(audio);
  const { window } = phrase;
  const offset = Math.round(window.start * RATE);
  const silences = await silencesOf(whole);
  const starts = startsOf(whole, times);
  // Only the phrase ships, so nothing outside it may change.
  const { edits, spans } = joinAdjacent(
    wanted,
    own.map(({ word }, i) => ({
      start: Math.max(starts[wanted[i].from], phrase.start),
      end: Math.min(spanOf(word, times, starts, silences, whole.length / RATE).end, phrase.end),
    })),
  );
  const sent = wordsOf(shown).slice(window.from, window.to).join(" ");
  const inWindow = edits.map((edit) => ({ ...edit, from: edit.from - window.from, to: edit.to - window.from }));

  const signal = AbortSignal.timeout(DEADLINE_MS);
  const replaced = await replaceWords(
    whole.slice(offset, Math.round(window.end * RATE)),
    sent,
    inWindow,
    spans.map(({ start, end }) => ({ start: start - window.start, end: end - window.start })),
    options,
    signal,
  );
  if (!replaced.ok) return replaced;
  const { samples, seconds } = replaced;

  const grown = spans.reduce((sum, { start, end }, i) => sum + seconds[i] - (end - start), 0);
  const lengthSec = phrase.end - phrase.start + grown;
  const from = Math.round((phrase.start - window.start) * RATE);
  const words = edits.map((edit) => edit.words.join(" "));
  const masterSha256 = await keepDesignAudio(await encodeFlac(samples), BASE_LANG, "audio/flac");
  const flag = words.map((each, i) => oddLength(each, seconds[i])).find(Boolean) ?? null;
  return {
    ok: true,
    made: {
      said: transcriptWith(sent, inWindow),
      masterSha256,
      lengthSec,
      spans: spans.map((span, i) => ({ ...span, from: edits[i].from, to: edits[i].to, words: words[i], seconds: seconds[i] })),
      flag: flag ?? (await heardWrong(samples.slice(from, from + Math.round(lengthSec * RATE)), reader, options, signal)),
    },
  };
}

/** Never throws: the variant is already paid for, and a person can listen instead. */
async function heardWrong(phrase: Int16Array, reader: Reader, options: FishOptions, signal: AbortSignal): Promise<string | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const heard = await transcribe(await encodeMp3(phrase), "en", {
      ...options,
      fetchImpl: ((url, init) => fetchImpl(url, { ...init, signal })) as typeof fetch,
    });
    return misheard(heard, reader);
  } catch (error) {
    console.warn("infill: a variant could not be transcribed", error);
    return "It could not be checked against what it should say.";
  }
}

/** The whole take with `phrase`'s sentence replaced by a variant's master, as a player hears it. */
export async function inFullLine(take: InfillTake, phrase: Phrase, master: Buffer): Promise<Buffer | null> {
  const audio = await lineTake(take.line, BASE_LANG, take.version);
  if (!audio) return null;
  const [whole, patched] = await Promise.all([decode(audio), decode(master)]);
  return encodeMp3(withPhrase(whole, phrase, patched));
}

export function withPhrase(whole: Int16Array, { window }: Phrase, patched: Int16Array): Int16Array {
  const before = whole.subarray(0, Math.round(window.start * RATE));
  const after = whole.subarray(Math.round(window.end * RATE));
  const out = new Int16Array(before.length + patched.length + after.length);
  out.set(before, 0);
  out.set(patched, before.length);
  out.set(after, before.length + patched.length);
  return out;
}
