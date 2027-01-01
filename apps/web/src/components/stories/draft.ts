/** A story while it is edited. Every row has a `uid` React can follow: a new line has no id yet. */
import {
  kindOf,
  textOf,
  type LineKind,
  type StoryDoc,
} from "@/lib/stories/types";

export type DraftLine = { uid: number; id: string | null; kind: LineKind; text: string; voiceText: string | null };
export type DraftPart = { uid: number; title: string; lines: DraftLine[] };
export type DraftSource = { uid: number; title: string; url: string };
export type Draft = Pick<StoryDoc, "title" | "teaser" | "teller" | "kind" | "length" | "places"> & {
  /** As typed, split on commas when it is sent. */
  races: string;
  sources: DraftSource[];
  parts: DraftPart[];
};

/** What the save route takes: the server refuses what is not a story yet. */
export type StoryInput = Omit<StoryDoc, "parts"> & {
  parts: { title: string; lines: ({ id?: string; voiceText?: string } & Partial<Record<LineKind, string>>)[] }[];
};

let last = 0;
const uid = () => ++last;

export const newLine = (kind: LineKind = "say"): DraftLine => ({ uid: uid(), id: null, kind, text: "", voiceText: null });
export const newPart = (): DraftPart => ({ uid: uid(), title: "", lines: [newLine()] });
export const newSource = (): DraftSource => ({ uid: uid(), title: "", url: "" });

export function draftOf(doc: StoryDoc | null): Draft {
  if (!doc) {
    return {
      title: "",
      teaser: "",
      teller: "horde",
      kind: "local",
      length: "short",
      places: [],
      races: "",
      sources: [],
      parts: [newPart()],
    };
  }
  return {
    ...doc,
    races: doc.races.join(", "),
    sources: doc.sources.map((source) => ({ uid: uid(), ...source })),
    parts: doc.parts.map((part) => ({
      uid: uid(),
      title: part.title,
      lines: part.lines.map((line) => ({
        uid: uid(),
        id: line.id,
        kind: kindOf(line),
        text: textOf(line),
        voiceText: line.voiceText ?? null,
      })),
    })),
  };
}

/** The draft of the story as it was saved, on the rows it was saved from. */
export function settled(from: Draft, doc: StoryDoc): Draft {
  const next = draftOf(doc);
  next.sources.forEach((source, s) => (source.uid = from.sources[s]?.uid ?? source.uid));
  next.parts.forEach((part, p) => {
    const old = from.parts[p];
    part.uid = old?.uid ?? part.uid;
    part.lines.forEach((line, l) => (line.uid = old?.lines[l]?.uid ?? line.uid));
  });
  return next;
}

export function inputOf(draft: Draft): StoryInput {
  return {
    ...draft,
    races: draft.races.split(",").map((race) => race.trim().toLowerCase()).filter(Boolean),
    sources: draft.sources.map(({ title, url }) => ({ title, url: url.trim() })),
    parts: draft.parts.map(({ title, lines }) => ({
      title,
      lines: lines.map(({ id, kind, text, voiceText }) => ({
        ...(id !== null && { id }),
        [kind]: text,
        // Kept in the draft while the line is an emote, so switching back brings it back.
        ...(voiceText?.trim() && kind !== "emote" ? { voiceText } : {}),
      })),
    })),
  };
}

export function moved<T>(items: readonly T[], index: number, by: -1 | 1): T[] {
  const next = [...items];
  if (index + by < 0 || index + by >= next.length) return next;
  [next[index], next[index + by]] = [next[index + by], next[index]];
  return next;
}

const MAX_SLUG = 60;

/** The id a title proposes. Cut between words. */
export function slugOf(title: string): string {
  const words = title
    .normalize("NFD")
    .replace(/[\p{M}'’]/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let slug = "";
  for (const word of words) {
    const next = slug ? `${slug}-${word}` : word.slice(0, MAX_SLUG);
    if (next.length > MAX_SLUG) break;
    slug = next;
  }
  return slug;
}
