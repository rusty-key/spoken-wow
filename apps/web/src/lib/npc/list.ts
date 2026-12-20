/**
 * /npcs's view: which NPCs its filters keep, in what order, and which page of them shows.
 *
 * Applied on the server, which sends the browser one page rather than every NPC on file. Free of
 * node imports: NpcEditor reads the same URL with these to draw its filters and sort headers.
 */
import { flavorOptionsFor } from "../contributions/speaker";
import { clientFilterOf, matchesClient, type ClientFamily, type ClientFilter } from "../contributions/client";
import type { NpcSummary } from "../contributions/triage";
import type { Roster } from "../voices/roster";
import { isProvenance, type Provenance } from "./npc";
import type { NpcBodyAnswer } from "./store";

export const PAGE_SIZE = 100;

/** An NPC as /npcs lists it. */
export type NpcRow = NpcSummary & {
  /** The client family whose guess filed it; null for one only the extract names. */
  client: ClientFamily | null;
  /** Its bodies, where it is split by body. */
  bodies: NpcBodyAnswer[];
  direction: string | null;
  /** The page language's own direction. */
  languageDirection: string | null;
};

export type SortColumn = "id" | "name";
export type Sort = { column: SortColumn; direction: "asc" | "desc" };

/** `?sort=name`, `?sort=-id`: the column, descending when signed. By id, ascending, unsaid. */
export function sortOf(param: string | null | undefined): Sort {
  const direction = param?.startsWith("-") ? "desc" : "asc";
  const column = param?.replace(/^-/, "");
  return { column: column === "name" ? "name" : "id", direction };
}

export function sortParam(sort: Sort): string | undefined {
  if (sort.column === "id" && sort.direction === "asc") return undefined;
  return `${sort.direction === "desc" ? "-" : ""}${sort.column}`;
}

/** A click on the column in force flips it; on another, sorts by that one ascending. */
export function nextSort(current: Sort, column: SortColumn): Sort {
  if (current.column !== column) return { column, direction: "asc" };
  return { column, direction: current.direction === "asc" ? "desc" : "asc" };
}

/** Unnamed NPCs last either way, as nothing to read. */
function compare(sort: Sort): (a: NpcSummary, b: NpcSummary) => number {
  const sign = sort.direction === "asc" ? 1 : -1;
  if (sort.column === "id") return (a, b) => sign * (a.npcId - b.npcId);
  return (a, b) => {
    if (!a.npcName || !b.npcName) return Number(!a.npcName) - Number(!b.npcName);
    return sign * a.npcName.localeCompare(b.npcName) || a.npcId - b.npcId;
  };
}

export const PROGRESSES = ["unfinished", "doubtful", "finished"] as const;
export type Progress = (typeof PROGRESSES)[number];

export function isProgress(value: unknown): value is Progress {
  return (PROGRESSES as readonly unknown[]).includes(value);
}

/**
 * Whether this NPC's voice still has a blank to fill: type, gender where the type has genders,
 * or a flavor its type and gender offer. A confirmed row with every field null is settled rather
 * than blank -- someone decided it has no type -- so it counts as finished.
 */
function unfinished(npc: NpcSummary, roster: Roster): boolean {
  if (npc.confirmed && !npc.race && !npc.gender && !npc.flavor) return false;
  if (!npc.race) return true;
  if (!npc.gender && !roster.isGenderless(npc.race)) return true;
  return !npc.flavor && flavorOptionsFor(npc.race, npc.gender, roster).length > 0;
}

/** A blank outranks a doubt, being the more pressing thing to fill; "finished" is neither. */
function progressOf(npc: NpcSummary, roster: Roster): Progress {
  if (unfinished(npc, roster)) return "unfinished";
  return npc.doubtful ? "doubtful" : "finished";
}

/** Whether the NPC, or any body it is split into, is of this type and read by this voice. */
function matchesSpeaker(npc: NpcRow, roster: Roster, type: string | undefined, voice: string | undefined): boolean {
  if (!type && !voice) return true;
  return [npc, ...npc.bodies].some(
    (answer) =>
      (!type || answer.race === type) &&
      (!voice || roster.voiceFor(answer.race, answer.gender, answer.flavor) === voice),
  );
}

export type NpcFilters = {
  query: string;
  provenance: Provenance | undefined;
  progress: Progress | undefined;
  /** Taken as written rather than checked against the roster: an unknown one matches nothing. */
  type: string | undefined;
  voice: string | undefined;
  client: ClientFilter;
  sort: Sort;
  page: number;
};

/** The view a URL asks for. Absent is the default client bin, so "all" is written out. */
export function filtersOf(get: (name: string) => string | null | undefined): NpcFilters {
  const speaker = get("speaker");
  const progress = get("progress");
  return {
    query: get("q") ?? "",
    provenance: isProvenance(speaker) ? speaker : undefined,
    progress: isProgress(progress) ? progress : undefined,
    type: get("type") || undefined,
    voice: get("voice") || undefined,
    client: clientFilterOf(get("client")),
    sort: sortOf(get("sort")),
    page: Math.max(1, Math.floor(Number(get("page")) || 1)),
  };
}

/** The page of `rows` the filters ask for, with how many matched in all. */
export function pageOfNpcs(
  rows: NpcRow[],
  roster: Roster,
  filters: NpcFilters,
): { rows: NpcRow[]; total: number; page: number; pages: number } {
  const needle = filters.query.trim().toLowerCase();
  const matching = rows
    .filter((npc) => matchesClient(npc.client, filters.client))
    .filter((npc) => !needle || String(npc.npcId).includes(needle) || (npc.npcName ?? "").toLowerCase().includes(needle))
    .filter((npc) => !filters.provenance || npc.provenance === filters.provenance)
    .filter((npc) => !filters.progress || progressOf(npc, roster) === filters.progress)
    .filter((npc) => matchesSpeaker(npc, roster, filters.type, filters.voice))
    .sort(compare(filters.sort));
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  return { rows: matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: matching.length, page, pages };
}
