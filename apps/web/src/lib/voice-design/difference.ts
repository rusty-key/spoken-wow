/**
 * What's different: how a sample line's take in a designed version differs from its live take,
 * or from an earlier take of the line the reviewer picked; or how the version's take of the
 * reference text differs from the game reference clip saying the same words.
 * Gemini hears both and the game reference; Claude reads a picture and the measurements of the three.
 * Each runs on the caller's own key. Nothing is kept; asking again asks again.
 */
import "server-only";

import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";
import { readReference, readReferenceAudio } from "@/lib/voices/references";

import { DesignError } from "./access";
import { gameClip } from "./analyse";
import { readDesignAudio } from "./audio";
import { describeDifferenceClaude } from "./claude";
import { found } from "./design";
import { evidenceTable } from "./evidence";
import { describeDifference, describeReferenceDifference } from "./gemini";
import { targetName, type Difference } from "./judging";
import { measureAudio, viewAudio } from "./measure";
import { archetypeOf, corpusLine, lineTake } from "./sources";
import { readAnalysis, readDesign } from "./store";
import type { Analysis, Design, Judge } from "./types";

export type DifferenceDeps = {
  read: (lang: Lang, id: string) => Promise<Design | null>;
  line: (lang: Lang, lineId: string) => Promise<CorpusLine | null>;
  take: (line: CorpusLine, lang: Lang, version?: number) => Promise<Buffer | null>;
  audio: (sha256: string, lang: Lang) => Promise<Buffer | null>;
  reference: (slot: string, lang: Lang) => Promise<Buffer | null>;
  /** The stored reference window, whose transcript is the reference text; never a cut standing in for it. */
  referenceClip: (slot: string, lang: Lang) => Promise<{ audio: Buffer; clipHash: string; updatedAt: string } | null>;
  analysis: (lang: Lang, id: string) => Promise<Analysis | null>;
  measure: typeof measureAudio;
  view: typeof viewAudio;
  describe: typeof describeDifference;
  describeReference: typeof describeReferenceDifference;
  describeClaude: typeof describeDifferenceClaude;
};

const LIVE: DifferenceDeps = {
  read: readDesign,
  line: corpusLine,
  take: lineTake,
  audio: readDesignAudio,
  reference: gameClip,
  referenceClip: async (slot, lang) => {
    const stored = await readReference(slot, lang);
    const audio = stored ? await readReferenceAudio(slot, lang, stored.sha256) : null;
    return audio ? { audio, clipHash: stored!.clipHash, updatedAt: stored!.updatedAt } : null;
  },
  analysis: readAnalysis,
  measure: measureAudio,
  view: viewAudio,
  describe: describeDifference,
  describeReference: describeReferenceDifference,
  describeClaude: describeDifferenceClaude,
};

/** Claude's answer also carries its prompt changes and the picture it read, base64, for the reviewer to see. */
export type JudgedDifference = Difference & { by: Judge; fixes?: string[]; image?: string | null };

export async function differenceFromLive(
  input: { lang: Lang; id: string; position: number; apiKey: string; by: Judge; take?: number },
  deps: DifferenceDeps = LIVE,
): Promise<JudgedDifference> {
  const design = await found(deps.read, input.lang, input.id);
  const sample = design.samples.find((s) => s.position === input.position);
  if (!sample) throw new DesignError(`v${design.version} has no sample line ${input.position + 1}`, 404);
  // Read beside the takes: it is an ffmpeg cut when the slot has no stored reference window.
  const reading = deps.reference(design.slot, input.lang).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
  const line = await deps.line(input.lang, sample.lineId);
  if (!line) throw new DesignError(`${sample.lineId} is no longer in the corpus`, 409);
  const [live, audio] = await Promise.all([deps.take(line, input.lang, input.take), deps.audio(sample.sha256, input.lang)]);
  if (!live) {
    throw new DesignError(input.take === undefined ? `${sample.lineId} has no live take to compare with` : `v${input.take} of ${sample.lineId} is not in the archive`, 409);
  }
  if (!audio) throw new DesignError(`v${design.version}'s take of ${sample.lineId} is missing from the archive`, 409);

  if (input.by === "gemini") {
    // Without the game clip Gemini still compares the two takes; accent and persona lose their anchor.
    const read = await reading;
    const reference = read instanceof Error ? null : read;
    const said = await deps.describe({ apiKey: input.apiKey, slot: design.slot, version: design.version, text: sample.text, reference, live, sample: audio, take: input.take });
    return { ...said, by: "gemini" };
  }

  const reference = await reading;
  if (reference instanceof Error) throw reference;
  if (!reference) throw new DesignError(`${design.slot} has no reference clip on the site for Claude to compare with`, 409);
  const label = `v${design.version}`;
  const [measured, image, archetype] = await Promise.all([
    deps.measure([reference, live, audio]),
    deps.view({ reference, live, sample: audio, label }),
    archetypeOf(design, input.lang, deps.analysis),
  ]);
  const numbers = measured ? evidenceTable({ reference: measured[0], live: measured[1], sample: measured[2], label, ...(input.take === undefined ? {} : { target: targetName(input.take) }) }) : "";
  // Claude cannot hear: with neither picture nor numbers it would only guess.
  if (!image && !numbers) throw new DesignError("Claude reads a picture and measurements of the takes, and the site could not make either", 503);
  const said = await deps.describeClaude({
    apiKey: input.apiKey,
    slot: design.slot,
    version: design.version,
    text: sample.text,
    archetype,
    prompt: design.prompt,
    notes: design.reviews.map((review) => review.note).filter(Boolean),
    numbers,
    image,
    take: input.take,
  });
  return { ...said, by: "claude", image: image ? image.toString("base64") : null };
}

export async function differenceFromReference(
  input: { lang: Lang; id: string; apiKey: string; by: Judge },
  deps: DifferenceDeps = LIVE,
): Promise<JudgedDifference> {
  const design = await found(deps.read, input.lang, input.id);
  const label = `v${design.version}`;
  const voiced = design.referenceSample;
  if (!voiced) throw new DesignError(`${label} has not voiced the reference text`, 409);
  const [clip, audio] = await Promise.all([deps.referenceClip(design.slot, input.lang), deps.audio(voiced.sha256, input.lang)]);
  if (!clip) throw new DesignError(`${design.slot} has no reference clip on the site to compare with`, 409);
  // A new reference window says other words, and judging a take of the old ones against it is noise.
  // A take voiced before its clipHash was kept falls back to the date, which pinning also moves.
  const changed = voiced.clipHash ? clip.clipHash !== voiced.clipHash : clip.updatedAt > voiced.voicedAt;
  if (changed) throw new DesignError(`the reference clip changed after ${label} voiced its text: voice the reference text again`, 409);
  if (!audio) throw new DesignError(`${label}'s take of the reference text is missing from the archive`, 409);
  const reference = clip.audio;

  if (input.by === "gemini") {
    const said = await deps.describeReference({ apiKey: input.apiKey, slot: design.slot, version: design.version, text: voiced.text, reference, sample: audio });
    return { ...said, by: "gemini" };
  }

  const [measured, image, archetype] = await Promise.all([
    deps.measure([reference, audio]),
    deps.view({ reference, sample: audio, label }),
    archetypeOf(design, input.lang, deps.analysis),
  ]);
  const numbers = measured ? evidenceTable({ reference: measured[0], sample: measured[1], label }) : "";
  if (!image && !numbers) throw new DesignError("Claude reads a picture and measurements of the takes, and the site could not make either", 503);
  const said = await deps.describeClaude({
    apiKey: input.apiKey,
    slot: design.slot,
    version: design.version,
    text: voiced.text,
    archetype,
    prompt: design.prompt,
    notes: design.reviews.map((review) => review.note).filter(Boolean),
    numbers,
    image,
    take: "reference",
  });
  return { ...said, by: "claude", image: image ? image.toString("base64") : null };
}
