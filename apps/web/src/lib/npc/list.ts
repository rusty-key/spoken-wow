/**
 * /npcs's view: which NPCs its filters keep, in what order, and which page shows. Applied on the
 * server, so the browser gets one page rather than every NPC on file. Free of node imports, as
 * the editor reads the same URL with it.
 */
import { pageOf } from "../contributions/query";
import { flavorOptionsFor } from "../contributions/speaker";
import { clientFilterOf, matchesClient, type ClientFamily, type ClientFilter } from "../contributions/client";
import type { NpcSummary } from "../contributions/triage";
import type { Roster } from "../voices/roster";
import { isProvenance, type Provenance } from "./npc";
import type { NpcBodyAnswer } from "./store";

export const PAGE_SIZE = 100;

export type NpcRow = NpcSummary & {
  /** The client family whose guess filed it; null for one only the extract names. */
  client: ClientFamily | null;
  bodies: NpcBodyAnswer[];
  direction: string | null;
  /** The page language's own direction. */
  languageDirection: string | null;
  /** Its English name, which search also matches where the page's language is another. */
  englishName: string | null;
};

export const NAME_STATES = ["other", "none", "own"] as const;
/** Named in the page's language, shown in another's while it has none, or not named at all. */
export type NameState = (typeof NAME_STATES)[number];

function isNameState(value: unknown): value is NameState {
  return (NAME_STATES as readonly unknown[]).includes(value);
}

export function nameStateOf(npc: NpcSummary, lang: string): NameState {
  if (!npc.npcName) return "none";
  return npc.npcNameLang === lang ? "own" : "other";
}

type SortColumn = "id" | "name";
type Sort = { column: SortColumn; direction: "asc" | "desc" };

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

const collator = new Intl.Collator();

/** Unnamed NPCs last either way, as nothing to read. */
function compare(sort: Sort): (a: NpcSummary, b: NpcSummary) => number {
  const sign = sort.direction === "asc" ? 1 : -1;
  if (sort.column === "id") return (a, b) => sign * (a.npcId - b.npcId);
  return (a, b) => {
    if (!a.npcName || !b.npcName) return Number(!a.npcName) - Number(!b.npcName);
    return sign * collator.compare(a.npcName, b.npcName) || a.npcId - b.npcId;
  };
}

const PROGRESSES = ["unfinished", "doubtful", "finished"] as const;
type Progress = (typeof PROGRESSES)[number];

function isProgress(value: unknown): value is Progress {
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

type NpcFilters = {
  query: string;
  provenance: Provenance | undefined;
  progress: Progress | undefined;
  /** Taken as written rather than checked against the roster: an unknown one matches nothing. */
  type: string | undefined;
  voice: string | undefined;
  client: ClientFilter;
  name: NameState | undefined;
  sort: Sort;
  page: number;
};

/**
 * The view a URL asks for. Absent is the default client bin, and `defaultName` where given, so
 * "all" is written out for either.
 */
export function filtersOf(
  get: (name: string) => string | null | undefined,
  defaultName?: NameState,
): NpcFilters {
  const speaker = get("speaker");
  const progress = get("progress");
  const name = get("name") ?? defaultName;
  return {
    query: get("q") ?? "",
    provenance: isProvenance(speaker) ? speaker : undefined,
    progress: isProgress(progress) ? progress : undefined,
    type: get("type") || undefined,
    voice: get("voice") || undefined,
    client: clientFilterOf(get("client")),
    name: isNameState(name) ? name : undefined,
    sort: sortOf(get("sort")),
    page: pageOf(get("page")),
  };
}

function matchesQuery(npc: NpcRow, needle: string): boolean {
  if (!needle || String(npc.npcId).includes(needle)) return true;
  return [npc.npcName, npc.englishName].some((name) => name?.toLowerCase().includes(needle));
}

/**
 * The page of `rows` the filters ask for in `lang`, with how many matched in all and how many of
 * the client bin's NPCs are still shown in another language's name.
 */
export function pageOfNpcs(
  rows: NpcRow[],
  roster: Roster,
  filters: NpcFilters,
  lang: string,
): { rows: NpcRow[]; total: number; page: number; pages: number; unnamed: number } {
  const needle = filters.query.trim().toLowerCase();
  const inBin = rows.filter((npc) => matchesClient(npc.client, filters.client));
  const matching = inBin
    .filter((npc) => matchesQuery(npc, needle))
    .filter((npc) => !filters.name || nameStateOf(npc, lang) === filters.name)
    .filter((npc) => !filters.provenance || npc.provenance === filters.provenance)
    .filter((npc) => !filters.progress || progressOf(npc, roster) === filters.progress)
    .filter((npc) => matchesSpeaker(npc, roster, filters.type, filters.voice))
    .sort(compare(filters.sort));
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const unnamed = inBin.filter((npc) => nameStateOf(npc, lang) === "other").length;
  return { rows: matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total: matching.length, page, pages, unnamed };
}
