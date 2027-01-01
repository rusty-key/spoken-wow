/** A campfire story as it is stored: one document per version. Browser-safe. */

export const LINE_KINDS = ["say", "yell", "emote"] as const;

export type LineKind = (typeof LINE_KINDS)[number];

/**
 * One chat message, one click of Tell. Its text is under the name of its kind. `voiceText` is the same
 * words as the voice is sent them, with directions such as [sighs] that players must not see.
 */
export type StoryLine<Id = string> = { id: Id; voiceText?: string } & ({ say: string } | { yell: string } | { emote: string });

export const TELLERS = ["horde", "alliance", "any"] as const;
export const STORY_KINDS = ["local", "history", "legend"] as const;
export const LENGTHS = ["short", "medium", "long"] as const;

type Doc<Id> = {
  title: string;
  /** Shown in lists, never spoken. */
  teaser: string;
  /** The side whose players can tell it. */
  teller: (typeof TELLERS)[number];
  kind: (typeof STORY_KINDS)[number];
  length: (typeof LENGTHS)[number];
  /** Zone map ids. None for a story that belongs anywhere. */
  places: number[];
  /** Who the story is about. It has no say in who voices it. */
  races: string[];
  sources: { title: string; url: string }[];
  parts: { title: string; lines: StoryLine<Id>[] }[];
};

export type StoryDoc = Doc<string>;

/** A valid document whose lines may not have their keys yet. */
export type StoryDraft = Doc<string | null>;

/** What is wrong with a document and where, as `parts[1].lines[3]`. */
export type Problem = { path: string; message: string };

export function kindOf(line: StoryLine<unknown>): LineKind {
  return LINE_KINDS.find((kind) => kind in line)!;
}

export function textOf(line: StoryLine<unknown>): string {
  return (line as Record<string, string>)[kindOf(line)];
}

/** What the voice is sent for a line. */
export function voiceTextOf(line: StoryLine<unknown>): string {
  return line.voiceText ?? textOf(line);
}

export function linePath(part: number, line: number): string {
  return `parts[${part}].lines[${line}]`;
}

export const CLIP_STATES = ["ready", "outdated", "missing", "no-voice"] as const;
export type ClipState = (typeof CLIP_STATES)[number];
/** A clip as the routes answer with it. Its text and voice stay on the server. */
export type Clip = {
  id: string;
  /** The id of the line it says. */
  line: string;
  /** `orc-male`. */
  teller: string;
  file: string;
  state: ClipState;
  /** A pronunciation it uses changed after it was made. */
  dirty: boolean;
  /** The live take's, null without one. */
  version: number | null;
  takes: number;
};
export type ClipCounts = Record<ClipState | "total", number>;
