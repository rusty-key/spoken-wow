/**
 * Revise: Gemini drafts a slot's next version from every version's review, so what an earlier
 * note fixed stays fixed. The race's other flavors' notes go with it, since "trolls need a
 * Jamaican accent" holds for every troll. Nothing is spent at ElevenLabs until Design is pressed.
 */
import "server-only";

import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";

import { DesignError } from "./access";
import { gameClip } from "./analyse";
import { readDesignAudio } from "./audio";
import { found } from "./design";
import { evidenceTable } from "./evidence";
import { reviseVoice, type HistoryVersion, type ReviseInput, type Revision, type SiblingNote } from "./gemini";
import { isRevisable } from "./groups";
import { targetName } from "./judging";
import { measureAudio } from "./measure";
import { archetypeOf, corpusLine, lineTake } from "./sources";
import { listDesigns, readAnalysis, readDesign } from "./store";
import { heldSampleMarks, heldSamples, type Analysis, type Design, type Measures } from "./types";

export type ReviseDeps = {
  read: (lang: Lang, id: string) => Promise<Design | null>;
  all: (lang: Lang) => Promise<Design[]>;
  reference: (slot: string, lang: Lang) => Promise<Buffer | null>;
  audio: (sha256: string, lang: Lang) => Promise<Buffer | null>;
  line: (lang: Lang, lineId: string) => Promise<CorpusLine | null>;
  live: (line: CorpusLine, lang: Lang, version?: number) => Promise<Buffer | null>;
  measure: typeof measureAudio;
  analysis: (lang: Lang, id: string) => Promise<Analysis | null>;
  revise: typeof reviseVoice;
};

const LIVE: ReviseDeps = {
  read: readDesign,
  all: listDesigns,
  reference: gameClip,
  audio: readDesignAudio,
  line: corpusLine,
  live: lineTake,
  measure: measureAudio,
  analysis: readAnalysis,
  revise: reviseVoice,
};

const raceOf = (slot: string) => slot.split("-")[0];

/** Each other flavor of the race's newest note, from its newest version back, labelled with its slot. */
export function siblingNotes(designs: readonly Design[], slot: string): SiblingNote[] {
  const notes = new Map<string, SiblingNote>();
  // Each slot's versions arrive newest first, so the first note found per slot is its newest.
  for (const design of designs) {
    if (design.slot === slot || raceOf(design.slot) !== raceOf(slot) || notes.has(design.slot)) continue;
    const note = [...design.reviews].reverse().find((review) => review.note)?.note;
    if (note) notes.set(design.slot, { slot: design.slot, version: design.version, note });
  }
  return [...notes.values()];
}

/**
 * The slot's versions up to `upTo`, oldest first, each with its verdicts and the first later version
 * marked good. Versions after the one revised are left out: their notes are about voices it never was.
 */
export function slotHistory(designs: readonly Design[], slot: string, upTo = Infinity): HistoryVersion[] {
  const versions = designs.filter((design) => design.slot === slot && design.version <= upTo).sort((a, b) => a.version - b.version);
  return versions.map((design) => ({
    version: design.version,
    prompt: design.prompt,
    reviews: design.reviews,
    satisfiedBy: versions.find((later) => later.version > design.version && later.reviews.some((review) => review.status === "good"))?.version ?? null,
  }));
}

export async function reviseDesign(
  input: { lang: Lang; id: string; apiKey: string },
  deps: ReviseDeps = LIVE,
): Promise<Revision & { archetype: string }> {
  const design = await found(deps.read, input.lang, input.id);
  const last = design.reviews.at(-1);
  if (!isRevisable(design)) {
    throw new DesignError(
      last?.status === "good"
        ? `v${design.version} is marked good; nothing to revise`
        : `voice v${design.version}'s sample lines first: Gemini listens to one`,
      409,
    );
  }
  // A take the reviewer compared against is the voice they want, so its line is the one to hear;
  // else the line they marked off; else the first.
  // A line voiced since the verdict may be another line in the same place, whose take N is unrelated.
  const held = heldSamples(last, design);
  const picked = last?.observations.findLast((seen) => typeof seen.against === "number" && seen.position !== undefined && held.has(seen.position));
  const marks = heldSampleMarks(last, design);
  const chosen =
    design.samples.find((sample) => sample.position === picked?.position) ??
    design.samples.find((sample) => marks[`sample:${sample.position}`] === "off") ??
    design.samples[0];
  // The reference text has no line to hear, so only an earlier take of a line is picked.
  const take = typeof picked?.against === "number" ? picked.against : undefined;

  const [reference, sample, live, designs, archetype] = await Promise.all([
    deps.reference(design.slot, input.lang),
    deps.audio(chosen.sha256, input.lang),
    // A line gone from the corpus or never voiced still has its take in the version to hear.
    deps.line(input.lang, chosen.lineId).then((line) => (line ? deps.live(line, input.lang, take) : null)),
    deps.all(input.lang),
    archetypeOf(design, input.lang, deps.analysis),
  ]);
  if (!sample) throw new DesignError(`v${design.version}'s sample line is missing from the archive`, 409);
  // Revising toward the live take instead would undo what the reviewer compared against.
  if (take !== undefined && !live) throw new DesignError(`take ${take} of ${chosen.lineId} is not in the archive`, 409);

  const label = `v${design.version}`;
  // A slot without a game clip is still revised: the notes carry the accent and persona.
  const sent = [reference, live, sample];
  const clips = sent.filter((clip): clip is Buffer => clip !== null);
  const measured = await deps.measure(clips);
  const [ofReference, ofLive, ofSample] = sent.map((clip, i) => (clip && measured ? (measured[sent.slice(0, i).filter(Boolean).length] ?? null) : null));
  const numbers = measured
    ? evidenceTable({ reference: ofReference, live: ofLive, sample: ofSample, label, ...(take === undefined ? {} : { target: targetName(take) }) })
    : "";

  const revision = await deps.revise({
    apiKey: input.apiKey,
    slot: design.slot,
    version: design.version,
    status: last?.status ?? "not reviewed yet",
    history: slotHistory(designs, design.slot, design.version),
    siblings: siblingNotes(designs, design.slot),
    archetype,
    prompt: design.prompt,
    previewText: design.previewText,
    line: chosen.text,
    take,
    numbers,
    reference,
    live,
    sample,
  });
  // Handed back so the version it becomes keeps it: a revision of a revision has no comparison to ask.
  return { ...revision, archetype };
}
