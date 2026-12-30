/** Making one infilled clip: each placeholder replaced in turn on the admin's own fish.audio key. */
import "server-only";

import type { Failure } from "@/lib/generation/errors";
import { BASE_LANG } from "@/lib/lang";
import { keepDesignAudio } from "@/lib/voice-design/audio";
import { lineTake } from "@/lib/voice-design/sources";
import type { FishOptions } from "@/lib/voices/fish";

import { decode, encodeMp3, RATE, silencesOf, startsOf } from "./audio";
import { addClip, type InfillTake } from "./store";
import type { InfillClip, InfillSpans } from "./types";
import { replaceWords } from "./voice";
import { editsFor, joinAdjacent, placeholdersOf, spanOf, transcriptWith, type Edit, type Placeholder, type Reader, type Span } from "./words";

/** For all of a clip's requests: nginx gives up at 60 s, and a clip finished after that is paid for unseen. */
const DEADLINE_MS = 45_000;

/** A request that cannot be made as asked. The message is fit to show. */
export class InfillError extends Error {}

function placed({ line, shown }: InfillTake): Placeholder[] {
  const placeholders = placeholdersOf(line.originalText, shown, line.playerGender, line.game);
  if (!placeholders) throw new InfillError("This take says other words than the line does now, so the word to replace cannot be placed.");
  return placeholders;
}

async function samplesOf({ line, version }: InfillTake): Promise<Int16Array> {
  const audio = await lineTake(line, BASE_LANG, version);
  if (!audio) throw new InfillError("This take's audio was not kept.");
  return decode(audio);
}

/** Where each placeholder is said, to show and adjust before anything is spent. */
export async function suggestSpans(take: InfillTake): Promise<InfillSpans> {
  const placeholders = placed(take);
  const times = take.wordTimes;
  if (!times) return { spans: placeholders.map(() => null) };
  const samples = await samplesOf(take);
  const silences = await silencesOf(samples);
  const starts = startsOf(samples, times);
  return { spans: placeholders.map(({ word }) => spanOf(word, times, starts, silences, samples.length / RATE)) };
}

/** The placeholder's span, begun at its article where that is said again too. */
function widened(span: Span, edit: Edit, { word }: Placeholder, starts: number[] | null): Span {
  return starts && edit.from < word ? { ...span, start: Math.min(span.start, starts[edit.from]) } : span;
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
  const whole = await samplesOf(take);
  const durationSec = whole.length / RATE;
  const starts = take.wordTimes && startsOf(whole, take.wordTimes);
  const cuts = spans.map((span, i) => widened(span, edits[i], placeholders[i], starts));
  for (const [i, { start, end }] of cuts.entries()) {
    if (!(start >= (cuts[i - 1]?.end ?? 0) && end > start && end <= durationSec + 0.01)) {
      throw new InfillError("A word's start and end must be inside the clip, in order, and not overlap the next word's.");
    }
  }

  const joined = joinAdjacent(edits, cuts);
  const replaced = await replaceWords(whole, take.shown, joined.edits, joined.spans, options, AbortSignal.timeout(DEADLINE_MS));
  if (!replaced.ok) return replaced;
  const { samples, raw } = replaced;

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
