import type { Kind, Placeholder, Reader, Span } from "./words";

export type InfillClip = Reader & {
  id: string;
  takeVersion: number;
  transcript: string;
  patchedSha256: string;
  rawSha256: string;
  createdAt: string;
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
  /** Null for a line nobody has voiced. */
  take: { version: number; timed: boolean } | null;
  /** List price of one variant were fish.audio to bill the whole transcript, which it does not document. */
  costUsd: number | null;
  clips: InfillClip[];
};

export type InfillFilter = { kind: Kind | "any"; state: "any" | "untried" | "tried"; q: string; page: number };
export type InfillPage = { lines: InfillLine[]; total: number; page: number; pages: number };

/** One suggested span per placeholder, null where the take has no word times. */
export type InfillSpans = { spans: (Span | null)[]; durationSec: number };
