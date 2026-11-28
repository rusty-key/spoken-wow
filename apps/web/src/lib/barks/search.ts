// Filtering the bark catalogue, as a pure function of it and a SearchContext, as
// lib/bosses/search.ts does for bosses.
//
// A take is current when its hash is the bark's text as either provider shapes it: a take does
// not say which provider cut it, and the two shape a sound like <grunts> differently.

import { byState, type StateCounts } from "@/lib/audio-state";
import { isDirty } from "@/lib/generation/dirty";
import { PAGE_SIZE } from "@/lib/page-size";
import type { SearchContext, Take } from "@/lib/places/catalogue";
import { madeByFacets, madeByMatches, type MadeBy, type MadeByFacets } from "@/lib/takes/made-by";

import type { BarkEntry, BarkKind } from "./catalogue";
import { SHORT_LINE, type LineFilters, type State } from "./filters";

/** A bark with what is sent to its voice and the hashes a current take may carry. */
export type VoicedBark = BarkEntry & { spoken: string; hashes: string[] };

export type ResultLine = {
  /** n:{gameFile}:{type}. */
  id: string;
  gameFile: number;
  type: string;
  kind: BarkKind;
  sets: number[];
  /** The type's 1-based place in the type list: the explorer's facet. */
  mapID: number;
  /** What the name column shows: the kind. */
  name: string;
  text: string;
  spoken: string;
  /** False when the type has no voice yet, so there is nothing to voice. */
  written: boolean;
  chars: number;
  short: boolean;
  file: string;
  state: State;
  take: Take | null;
  reportsOpen: number;
  dirty: boolean;
  madeBy: MadeBy | null;
  override: null;
  /** Actor recordings are not offered for barks. */
  recording?: null;
};

export type SearchResult = {
  lines: ResultLine[];
  total: number;
  totalChars: number;
  counts: StateCounts;
  dirty: number;
  offset: number;
  limit: number;
  madeBy?: MadeByFacets;
};

export function stateOf(hashes: string[], take: Take | undefined): State {
  if (!take) return "missing";
  return hashes.includes(take.textHash) ? "current" : "stale";
}

function decorate(entry: VoicedBark, place: number, context: SearchContext): ResultLine {
  const take = context.takes.get(entry.id);
  const chars = entry.spoken.length;
  // A bark without a voice has no file of its own; its id keeps it apart for the audio route.
  const file = entry.file ?? `barks/${entry.gameFile}.mp3`;
  return {
    id: entry.id,
    gameFile: entry.gameFile,
    type: entry.type,
    kind: entry.kind,
    sets: entry.sets,
    mapID: place,
    name: entry.kind,
    text: entry.text,
    spoken: entry.spoken,
    written: entry.voice !== null,
    chars,
    short: chars < SHORT_LINE,
    file,
    state: stateOf(entry.hashes, take),
    take: take ?? null,
    reportsOpen: context.reports.get(entry.id) ?? 0,
    madeBy: context.madeBy?.get(entry.id) ?? null,
    override: null,
    dirty: take
      ? isDirty({ file, text: entry.spoken, generatedAt: Date.parse(take.generatedAt) }, context.dirt)
      : false,
  };
}

function dayStart(day: string): number | null {
  const at = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(at) ? null : at;
}

function matchesQuery(line: ResultLine, needle: string, field: string): boolean {
  const q = needle.toLowerCase();
  const type = line.type.includes(q);
  const text = line.text.toLowerCase().includes(q);
  if (field === "type") return type;
  if (field === "text") return text;
  return type || text;
}

export function matching(lines: ResultLine[], filters: LineFilters = {}): ResultLine[] {
  let out = lines;
  const needle = filters.q?.trim();
  if (needle) out = out.filter((l) => matchesQuery(l, needle, filters.field ?? "any"));
  if (filters.mapID !== undefined) out = out.filter((l) => l.mapID === filters.mapID);
  if (filters.state) out = out.filter((l) => l.state === filters.state);
  if (filters.dirty) out = out.filter((l) => l.dirty);
  if (filters.short) out = out.filter((l) => l.short);
  if (filters.reports === "open") out = out.filter((l) => l.reportsOpen > 0);
  if (filters.line) out = out.filter((l) => l.id === filters.line);
  if (filters.model || filters.author) out = out.filter((l) => madeByMatches(l.madeBy ?? undefined, filters));
  if (filters.generatedAfter) {
    const at = dayStart(filters.generatedAfter);
    if (at !== null) out = out.filter((l) => l.take && Date.parse(l.take.generatedAt) >= at);
  }
  if (filters.generatedBefore) {
    const at = dayStart(filters.generatedBefore);
    if (at !== null) out = out.filter((l) => l.take && Date.parse(l.take.generatedAt) < at);
  }
  return out;
}

/** In catalogue order: type, then kind, then the game's file order. */
export function search(
  entries: VoicedBark[],
  context: SearchContext,
  filters: LineFilters = {},
  offset = 0,
  limit = PAGE_SIZE,
): SearchResult {
  const places = new Map<string, number>();
  for (const entry of entries) if (!places.has(entry.type)) places.set(entry.type, places.size + 1);
  const { counts, matched } = byState(
    matching(
      entries.map((entry) => decorate(entry, places.get(entry.type)!, context)),
      { ...filters, state: undefined },
    ),
    filters.state,
  );
  let totalChars = 0;
  let dirty = 0;
  for (const line of matched) {
    if (line.dirty) dirty++;
    totalChars += line.chars;
  }
  return {
    lines: matched.slice(offset, offset + limit),
    total: matched.length,
    totalChars,
    counts,
    dirty,
    offset,
    limit,
    ...(context.madeBy && { madeBy: madeByFacets(context.madeBy.values()) }),
  };
}
