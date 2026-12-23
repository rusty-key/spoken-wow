/** Making one infilled clip: each placeholder replaced in turn on the admin's own fish.audio key. */
import "server-only";

import { failure, type Failure } from "@/lib/generation/errors";
import { infill } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { keepDesignAudio } from "@/lib/voice-design/audio";
import type { FishOptions } from "@/lib/voices/fish";

import { decode, encodeMp3, framesOf, patch, RATE, silencesOf, wavOf } from "./audio";
import { addClip, takeAudio, type InfillTake } from "./store";
import type { InfillClip, InfillSpans } from "./types";
import { editsFor, placeholdersOf, spanOf, transcriptWith, type Edit, type Placeholder, type Reader, type Span } from "./words";

/** For all of a clip's requests together: past 60 s nginx answers for the site, and a clip still being made is paid for unseen. */
const DEADLINE_MS = 45_000;

/** A request that cannot be made as asked. The message is fit to show. */
export class InfillError extends Error {}

function placed({ line, shown }: InfillTake): Placeholder[] {
  const placeholders = placeholdersOf(line.originalText, shown, line.playerGender);
  if (!placeholders) throw new InfillError("This take says other words than the line does now, so the word to replace cannot be placed.");
  return placeholders;
}

async function samplesOf(file: string, version: number): Promise<Int16Array> {
  const audio = await takeAudio(file, version);
  if (!audio) throw new InfillError("This take's audio was not kept.");
  return decode(audio);
}

/** Where each placeholder is said, to show and adjust before anything is spent. */
export async function suggestSpans(file: string, take: InfillTake): Promise<InfillSpans> {
  const placeholders = placed(take);
  const samples = await samplesOf(file, take.version);
  const durationSec = samples.length / RATE;
  const times = take.wordTimes;
  if (!times) return { spans: placeholders.map(() => null), durationSec };
  const silences = await silencesOf(samples);
  return { spans: placeholders.map(({ word }) => spanOf({ from: word, to: word + 1 }, times, silences, durationSec)), durationSec };
}

/** The placeholder's span, begun at its article where that is said again too. */
function widened(span: Span, edit: Edit, { word }: Placeholder, times: number[] | null): Span {
  return times && edit.from < word ? { ...span, start: Math.min(span.start, times[edit.from]) } : span;
}

export async function makeClip(
  file: string,
  take: InfillTake,
  reader: Reader,
  spans: readonly Span[],
  userId: string,
  options: FishOptions,
): Promise<{ ok: true; clip: InfillClip } | { ok: false; failure: Failure }> {
  const placeholders = placed(take);
  const edits = editsFor(take.shown, placeholders, reader);
  if (!edits) throw new InfillError("Pick a race and a class for this line.");
  if (spans.length !== placeholders.length) throw new InfillError("Every word to replace needs its start and end.");
  let samples = await samplesOf(file, take.version);
  const durationSec = samples.length / RATE;
  const cuts = spans.map((span, i) => widened(span, edits[i], placeholders[i], take.wordTimes));
  for (const [i, { start, end }] of cuts.entries()) {
    if (!(start >= (cuts[i - 1]?.end ?? 0) && end > start && end <= durationSec + 0.01)) {
      throw new InfillError("A word's start and end must be inside the clip, in order, and not overlap the next word's.");
    }
  }

  let raw = samples;
  const signal = AbortSignal.timeout(DEADLINE_MS);
  // The last word first, so the times of the words before it still hold.
  for (let i = edits.length - 1; i >= 0; i--) {
    const frames = framesOf(cuts[i], samples.length);
    const answer = await infill({ audio: wavOf(samples), transcript: transcriptWith(take.shown, edits, i), ...frames, signal }, options);
    if (!answer.ok) return answer;
    try {
      raw = await decode(answer.audio);
      samples = patch(samples, raw, frames);
    } catch (error) {
      console.error("infill: unusable answer", error);
      return { ok: false, failure: failure("upstream", "fish.audio answered with audio that cannot be used. It may still have charged for it.") };
    }
  }

  const [patchedSha256, rawSha256] = await Promise.all(
    [samples, raw].map(async (each) => keepDesignAudio(await encodeMp3(each), BASE_LANG)),
  );
  const clip = await addClip({
    ...reader,
    file,
    takeVersion: take.version,
    transcript: transcriptWith(take.shown, edits),
    spans: cuts,
    patchedSha256,
    rawSha256,
    durationSec: samples.length / RATE,
    createdBy: userId,
  });
  return { ok: true, clip };
}
