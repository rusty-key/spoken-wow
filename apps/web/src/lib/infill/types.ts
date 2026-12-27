import type { Kind, Placeholder, Reader, Span } from "./words";

export type InfillClip = Reader & {
  id: string;
  takeVersion: number;
  transcript: string;
  patchedSha256: string;
  rawSha256: string;
};

export type InfillLine = {
  file: string;
  lineId: string;
  npcName: string;
  voice: string;
  questTitle: string | null;
  /** What the live take says, or the line where it has none. */
  text: string;
  kinds: Kind[];
  /** Null where the take says other words than the line, so its words cannot be placed. */
  placeholders: Placeholder[] | null;
  take: { version: number; timed: boolean } | null;
  /** List price of one variant were fish.audio to bill the whole transcript, which it does not document. */
  costUsd: number | null;
  clips: InfillClip[];
  /** The run's, on the live take, newest first. */
  variants: InfillVariant[];
};

export const INFILL_STATES = ["any", "untried", "tried", "made", "flagged", "approved", "rejected", "failed"] as const;
export type InfillState = (typeof INFILL_STATES)[number];

export type InfillFilter = { kind: Kind | "any"; state: InfillState; q: string; page: number };
export type InfillPage = { lines: InfillLine[]; total: number; page: number; pages: number };

/** One suggested span per placeholder, null where the take has no word times. */
export type InfillSpans = { spans: (Span | null)[] };

export type VariantState = "waiting" | "making" | "made" | "approved" | "rejected" | "failed";

/** One attempt at a phrase said for one race and class. */
export type InfillVariant = Reader & {
  id: string;
  phrase: number;
  state: VariantState;
  /** Why it needs a listen before it is approved. */
  flag: string | null;
  error: string | null;
  said: string | null;
};

export type InfillRun = {
  state: "measuring" | "ready" | "making" | "paused";
  /** Why it paused itself. */
  problem: string | null;
  /** The fish.audio balance when it was started, to compare the real charge with the estimate. */
  creditAtStart: number | null;
  lines: number;
  measured: number;
  blocked: { file: string; reason: string }[];
  total: number;
  missing: number;
  costUsd: number;
  addedBytes: number;
  /** `addedBytes` against the packs' size now. */
  growth: number | null;
  counts: Record<VariantState | "flagged", number>;
  /** Approved ones the packs cannot ship yet. */
  encoding: number;
  /** Takes whose approved ones could not be prepared. Each is tried again. */
  stuck: { file: string; reason: string }[];
};
