import type { ReviewStatus } from "./groups";
import type { Against, Weight } from "./judging";
import type { PreviewMetrics } from "./limits";

/**
 * A clip's measurements (scripts/voice_measure.py): openSMILE's eGeMAPS functionals, and the
 * s-level, room tail and speech level a preview is chosen by. Any part the helper could not
 * measure is absent; imported previews may carry only the last three.
 */
export type Measures = PreviewMetrics & {
  f0Hz?: number;
  f0RangeSt?: number;
  hnrDb?: number;
  jitter?: number;
  shimmerDb?: number;
  alphaRatioDb?: number;
  hammarbergDb?: number;
  h1h2Db?: number;
  f1Hz?: number;
  f2Hz?: number;
  f3Hz?: number;
  loudness?: number;
  voicedPerSec?: number;
  durationSec?: number;
  pauseRate?: number;
  pauseMeanSec?: number;
  f0SdSt?: number;
  phraseEndSt?: number;
  loudnessSdDb?: number;
};

export type DesignPreview = { generatedVoiceId: string; sha256: string; measures: Measures | null };

/** A sampled line's live take, and the version of its take in the original voice when that is another one. */
export type LiveSample = { src: string; original: number | null };

export type DesignSample = {
  position: number;
  sha256: string;
  lineId: string;
  text: string;
  npcName: string | null;
  characters: number | null;
  credits: number | null;
  /** When this line was voiced; absent on a line not stored yet. */
  voicedAt?: string;
  /** The line voiced again with stage directions, kept beside this take. */
  directed?: DirectedTake;
};

/** A line voiced again with stage directions written from its original: `text` is what was sent, tags and all. */
export type DirectedTake = { sha256: string; text: string; characters: number | null; credits: number | null; voicedAt: string };

/** Which line of a version stage directions are for: the reference text, or a sample line by position. */
export type DirectionTarget = "reference" | number;

/** Gemini's directions for a line: the line with its tags in, and what it heard behind each. */
export type Directions = { directed: string; notes: DirectionNote[] };

export type DirectionNote = { tag: string; words: string; heard: string };

/** A version's take of its slot's reference transcript, for designers to hear beside the game clip. */
export type ReferenceSample = Pick<DesignSample, "sha256" | "text" | "characters" | "credits" | "directed"> & {
  voicedAt: string;
  /** The reference's clipHash when voiced; absent on takes voiced before it was kept. */
  clipHash?: string;
};

export type ClipMark = "good" | "off";

type SampledDesign = { samples: readonly Pick<DesignSample, "position" | "voicedAt">[]; sampledAt: string | null };

/**
 * The sample positions a verdict heard as they are now. A line voiced after the verdict is
 * another take, and a position the version no longer has names a line that is gone.
 */
export function heldSamples(review: { createdAt: string } | undefined, design: SampledDesign): Set<number> {
  if (!review) return new Set();
  return new Set(
    design.samples
      .filter((sample) => {
        const voiced = sample.voicedAt ?? design.sampledAt;
        return !voiced || review.createdAt >= voiced;
      })
      .map((sample) => sample.position),
  );
}

export function heldSampleMarks(review: { createdAt: string; clips: Record<string, ClipMark> } | undefined, design: SampledDesign): Record<string, ClipMark> {
  if (!review) return {};
  const held = new Set([...heldSamples(review, design)].map((position) => `sample:${position}`));
  return Object.fromEntries(Object.entries(review.clips).filter(([key]) => held.has(key)));
}

/** A player's answer to "Does this fit the character?" on /listen. */
export type Verdict = "fits" | "close" | "off" | "skip";

export const VERDICTS: readonly Verdict[] = ["fits", "close", "off", "skip"];

/** The player's answer as a model reads it: prompt text, so English whatever the page's language. */
export const VERDICT_PROMPT: Record<Verdict, string> = { fits: "Fits", close: "Close", off: "Doesn't fit", skip: "Skipped" };

/** What a note is named by across the page, the stored summary and the verdict's picks. */
export const noteKey = (showingId: number, voter: string) => `${showingId}|${voter}`;

export type FeedbackNote = {
  /** `u:<userId>` or `a:<uuid>`: what Hide names the note by. */
  voter: string;
  /** The account's name; null for an anonymous voter. */
  who: string | null;
  verdict: Verdict;
  note: string;
  at: string;
};

/** One press of Show to players and the votes players gave in it. */
export type Showing = {
  id: number;
  createdAt: string;
  createdByName: string | null;
  counts: Record<Verdict, number>;
  /** Newest first; hidden notes are left out, their verdicts still counted. */
  notes: FeedbackNote[];
  /** The lines players heard and voted on; null for a round from before they were kept. */
  samples: ShownLine[] | null;
  /** The version has been voiced again since: its votes are about `samples`, not its lines now. */
  linesChanged: boolean;
};

/** Every visible note of a version's rounds, newest first, with its key. */
export function notesOf(showings: readonly Pick<Showing, "id" | "notes">[]): { key: string; note: FeedbackNote }[] {
  return showings
    .flatMap((showing) => showing.notes.map((note) => ({ key: noteKey(showing.id, note.voter), note })))
    .sort((a, b) => b.note.at.localeCompare(a.note.at));
}

export type ShownLine = { sha256: string; text: string | null; npcName: string | null };

/** One theme of players' notes, rated by how much it can direct the next version. */
export type FeedbackCategory = {
  name: string;
  /** What these players want, in one or two sentences. */
  summary: string;
  usefulness: Weight;
  why: string;
  /** Its notes, as `<showingId>|<voter>`. */
  notes: string[];
};

/** Claude's summary of a version's players' notes. */
export type FeedbackSummary = {
  /** Most useful first. */
  categories: FeedbackCategory[];
  /** Every note Claude read, by `<showingId>|<voter>`, as it read then: one in no category was left out. */
  read: Record<string, string>;
  createdByName: string | null;
  createdAt: string;
};

/**
 * What players said that a reviewer picked to act on, as it read when picked: one player's note, or
 * a theme of the summary with its summary as the note.
 */
export type PlayerNote = { verdict: Verdict; note: string } | { theme: string; note: string };

export const isTheme = (pick: PlayerNote): pick is Extract<PlayerNote, { theme: string }> => "theme" in pick;

/** By position in its own summary, not by name: a summary made again may reuse a name for other words, and names repeat. */
export const themeKey = (summaryAt: string, index: number) => `theme|${summaryAt}|${index}`;

/** The current summary's themes among the picks; picks from an earlier summary match none. */
export const pickedThemes = (summary: Pick<FeedbackSummary, "createdAt" | "categories"> | null, picked: ReadonlySet<string>): number[] =>
  summary ? summary.categories.flatMap((_, index) => (picked.has(themeKey(summary.createdAt, index)) ? [index] : [])) : [];

/** Who compared the takes in What's different: Gemini listens, Claude reads a picture and numbers. */
export type Judge = "gemini" | "claude";

export const JUDGES: readonly Judge[] = ["gemini", "claude"];

export const JUDGE_NAME: Record<Judge, string> = { gemini: "Gemini", claude: "Claude" };

export const JUDGE_KEY: Record<Judge, "gemini" | "anthropic"> = { gemini: "gemini", claude: "anthropic" };

/**
 * A What's different finding added to a verdict: how the version's take sounds next to the live
 * take. A description of the version, never a wish: "slower" here means the reviewer may want faster.
 */
export const isTakeVersion = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1;

export type Observation = {
  by: Judge;
  note: string;
  /** The judge's suggested prompt changes; with `adopted`, only those the reviewer kept. */
  fixes?: string[];
  /** Revise reads adopted fixes as the reviewer's wishes; verdicts from before the choice keep them as suggestions. */
  adopted?: boolean;
  /** The earlier take of the line it was compared with, or the game reference clip; absent for the live take. */
  against?: Against;
  /** The sample line compared, so revise can hear the same take; absent on observations from before it was kept. */
  position?: number;
};

export type Review = {
  id: number;
  status: ReviewStatus;
  note: string;
  bestPreview: number | null;
  /** `sample:<n>` or `preview:<n>`. */
  clips: Record<string, ClipMark>;
  players: PlayerNote[];
  observations: Observation[];
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
};

export type Design = {
  id: string;
  lang: string;
  slot: string;
  version: number;
  prompt: string;
  previewText: string;
  previews: DesignPreview[];
  chosenPreview: number | null;
  voiceId: string | null;
  voiceName: string | null;
  holderId: string | null;
  holderName: string | null;
  voiceDeletedAt: string | null;
  sampleModel: string | null;
  analysisId: string | null;
  /** The designer's note on the version, such as which preview was saved and why. */
  note: string | null;
  /** Gemini's description of the voice: its archetype and, for a revision, what it heard. */
  analysis: Record<string, unknown> | null;
  samples: DesignSample[];
  sampledAt: string | null;
  /** Absent until the reference text is voiced in this version. */
  referenceSample?: ReferenceSample;
  /** Oldest first: the last is the version's verdict. */
  reviews: Review[];
  /** Whether players hear this version on /listen now: its slot's newest showing is of it. */
  isPublic: boolean;
  /** Shown, then voiced again: players still hear the lines it had when shown, until it is shown again. */
  playersHearOlderLines: boolean;
  /** Newest first. */
  showings: Showing[];
  feedbackSummary: FeedbackSummary | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
};

/** What Gemini said about one recording. Free-form strings beyond the ones the page shows. */
export type GeminiVoice = {
  archetype?: string;
  voice_design_prompt: string;
  preview_text: string;
  [field: string]: string | undefined;
};

export type GeminiResult = {
  voices: Record<string, GeminiVoice>;
  rankings?: Record<string, string[]>;
  same_actor_guess?: string;
};

export type Analysis = {
  id: string;
  group: string;
  /** Letter Gemini heard to the slot it was. */
  labels: Record<string, string>;
  result: GeminiResult;
  measurements: Record<string, Measures> | null;
  model: string;
  createdByName: string | null;
  createdAt: string;
};
