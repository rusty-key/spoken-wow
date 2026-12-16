/**
 * The query string /contributions's tabs and filter dropdowns write to, and the rule that sorts
 * new rows into ready and blocked.
 *
 * A free function, not inlined in ContributionTable's click handler, so the mapping -- combine
 * whichever dimension just changed with the other as it stands, the same rule ReportTable's own
 * `go` follows -- can be pinned by a test without rendering FilterChip or a page. Node-free, like
 * contributions.ts and npc.ts, whose types this one only composes: ContributionTable is a client
 * component and calls this directly on every dropdown change.
 */
import { listParam } from "../line-fields";
import type { ClientFilter } from "./client";
import type { ContributionStatus } from "./contributions";
import type { EnvelopeSource } from "./envelope";
import type { Roster } from "../voices/roster";
import type { Filter } from "../search";
import type { QuestSummary } from "./triage";

/**
 * Whether a row of the New tab can be accepted as it stands, the same in every language:
 * - a quest moment that already has the row's NPC as a speaker, in any language, needs nothing
 *   more (one whose speakers are others makes the NPC one more, so it needs an answer);
 * - any other quests row needs a speaker whose type, gender and flavor a voice reads, whoever
 *   set them (accept.ts's speakerFor);
 * - places and readables rows have no speaker to check.
 */
export const BUCKETS = ["ready", "blocked"] as const;

export type Bucket = (typeof BUCKETS)[number];

export function isBucket(value: unknown): value is Bucket {
  return BUCKETS.includes(value as Bucket);
}

export function bucketOf(
  row: { source: EnvelopeSource; locale: string; quest: QuestSummary | null; hasSpeaker: boolean },
  npc: { race: string | null; gender: string | null; flavor: string | null; conflict: readonly unknown[] } | null,
  roster: Roster,
): Bucket {
  if (row.source !== "quests") return "ready";
  if (row.quest !== "gossip" && row.hasSpeaker) return "ready";
  if (!npc || npc.conflict.length > 0) return "blocked";
  return roster.voiceFor(npc.race, npc.gender, npc.flavor) ? "ready" : "blocked";
}

/** Why a line waits on an admin, in groups the waiting tab counts. */
export type WaitingKind = "no-npc" | "conflict" | "unresolved" | "no-voice";

export type WaitingReason = {
  kind: WaitingKind;
  /** What is missing, in plain words, for the person who cannot fix it. */
  why: string;
  /** What an admin does about it. */
  fix: string;
};

/** The waiting tab's headings, one per kind, in the order the tab lists them. */
export const WAITING_KINDS: Record<WaitingKind, { title: string; fix: string }> = {
  "no-voice": { title: "No voice for this kind of NPC yet", fix: "An admin adds a voice for it, or picks another one for the NPC." },
  unresolved: { title: "We don't know who this NPC is", fix: "An admin sets the NPC's race and gender." },
  conflict: { title: "Two answers disagree who this NPC is", fix: "An admin picks the right one." },
  "no-npc": { title: "The game didn't say who speaks it", fix: "An admin names the NPC." },
};

/**
 * Why a row bucketOf sends to "blocked" is blocked, or null for a ready row: the same tests in the
 * same order, read out for the language's editors, who see these rows but cannot act on them.
 */
export function waitingReason(
  row: { source: EnvelopeSource; quest: QuestSummary | null; hasSpeaker: boolean },
  npc: { race: string | null; gender: string | null; flavor: string | null; conflict: readonly unknown[] } | null,
  roster: Roster,
  language: string,
): WaitingReason | null {
  if (row.source !== "quests") return null;
  if (row.quest !== "gossip" && row.hasSpeaker) return null;
  const reason = (kind: WaitingKind, why: string): WaitingReason => ({ kind, why, fix: WAITING_KINDS[kind].fix });
  if (!npc) return reason("no-npc", "The player's client didn't say which NPC speaks this line.");
  if (npc.conflict.length > 0) return reason("conflict", "The game data and an earlier answer disagree about who this NPC is.");
  if (!npc.race) return reason("unresolved", "Nobody has said yet what race and gender this NPC is, so its voice is unknown.");
  if (roster.voiceFor(npc.race, npc.gender, npc.flavor)) return null;
  const kind = [npc.race, npc.gender, npc.flavor].filter(Boolean).join(", ");
  return reason("no-voice", `The ${language} voices have none for ${kind} yet.`);
}

export type { ClientFilter };

/** A section of /contributions, which is the page's path: an envelope source. */
export const SECTIONS = ["quests", "readables", "places"] as const satisfies readonly EnvelopeSource[];

export type Section = (typeof SECTIONS)[number];

export function isSection(value: unknown): value is Section {
  return SECTIONS.includes(value as Section);
}

/** Whether a section's rows name a speaker, so they split into buckets and search by NPC. */
export function namesSpeaker(section: Section): boolean {
  return section === "quests";
}

/**
 * The quest panel a quests row was read off, as the addon's `event` field names it (SpokenQuests'
 * EVENT_PATHS): the detail, progress or reward panel.
 */
export const QUEST_STAGES = ["accept", "progress", "complete"] as const;

export type QuestStage = (typeof QUEST_STAGES)[number];

export function isQuestStage(value: unknown): value is QuestStage {
  return QUEST_STAGES.includes(value as QuestStage);
}

/** What the Stage dropdown offers: a quest panel, or gossip -- the quests rows tied to no quest. */
export const STAGES = [...QUEST_STAGES, "gossip"] as const;

export type Stage = (typeof STAGES)[number];

/** The stages picked, none meaning every row. */
export type StageFilter = readonly Stage[];

/** The `stage` query parameter, comma-separated, in STAGES order; anything else is dropped. */
export function stagesOf(value: unknown): Stage[] {
  return listParam(value, STAGES);
}

/**
 * Whether one row's Quest column satisfies the Stage dropdown. Any narrowed view drops every
 * row with no quest concept at all (places, readables).
 */
export function matchesStage(quest: QuestSummary | null, filter: StageFilter): boolean {
  if (filter.length === 0) return true;
  if (quest === null) return false;
  if (quest === "gossip") return filter.includes("gossip");
  return quest.stage !== null && filter.includes(quest.stage);
}

/**
 * The Sent by dropdown's steps: at least this many copies of the same text. More players sending
 * the same words is the confidence a reviewer has in them.
 */
export const SENT_STEPS = [2, 3, 5, 10] as const;

/** The `sent` query parameter as one of SENT_STEPS, or undefined for every row. */
export function minSentOf(value: unknown): number | undefined {
  const sent = Number(value);
  return SENT_STEPS.find((step) => step === sent);
}

/**
 * The columns the table can be ordered by -- only the ones that are columns of the stored row,
 * so the database does the ordering before the page is cut. NPC, quest and client are worked
 * out per row after the query, and paging a list sorted on them would mean resolving every row
 * in the queue first.
 */
export const SORT_COLUMNS = ["filed", "count"] as const;

export type SortColumn = (typeof SORT_COLUMNS)[number];

export type SortDirection = "asc" | "desc";

export type ContributionSort = { column: SortColumn; direction: SortDirection };

export function isSortColumn(value: unknown): value is SortColumn {
  return SORT_COLUMNS.includes(value as SortColumn);
}

export function isSortDirection(value: unknown): value is SortDirection {
  return value === "asc" || value === "desc";
}

/**
 * Most sent first: what triage works down, since a line many players pasted is one many
 * players are missing.
 */
export const DEFAULT_SORT: ContributionSort = { column: "count", direction: "desc" };

/**
 * The direction a column starts in when its header is first clicked: biggest and newest first.
 */
const FIRST_DIRECTION: Record<SortColumn, SortDirection> = {
  filed: "desc",
  count: "desc",
};

/** A header click: the column already sorted on flips, any other starts in its own direction. */
export function nextSort(current: ContributionSort, column: SortColumn): ContributionSort {
  if (current.column === column) return { column, direction: current.direction === "asc" ? "desc" : "asc" };
  return { column, direction: FIRST_DIRECTION[column] };
}

/** The `sort` and `dir` query parameters as a sort, falling back to DEFAULT_SORT. */
export function sortOf(column: unknown, direction: unknown): ContributionSort {
  if (!isSortColumn(column)) return DEFAULT_SORT;
  return { column, direction: isSortDirection(direction) ? direction : FIRST_DIRECTION[column] };
}

/** Which rows a section shows: new lines, corrections to lines we have, or both. */
export type Show = "all" | "lines" | "corrections";

export function isShow(value: unknown): value is Show {
  return value === "all" || value === "lines" || value === "corrections";
}

export type ContributionFilters = {
  status: ContributionStatus;
  bucket: Bucket;
  client: ClientFilter;
  /** A client build number; absent is every build. */
  build?: string;
  /** The section, which is the page's path rather than a filter. */
  source: Section;
  stage: StageFilter;
  /** Copies of the same text a row needs to be shown; absent is every row. */
  minSent?: number;
  sort: ContributionSort;
  /** Absent or blank searches nothing. */
  q?: string;
  /** Which field `q` is matched in; absent is "any". */
  searchIn?: Filter;
  /** Absent is "all". */
  show?: Show;
};

export type FilterChange = {
  status?: ContributionStatus;
  bucket?: Bucket;
  client?: ClientFilter;
  build?: string;
  stage?: StageFilter;
  minSent?: number;
  sort?: ContributionSort;
  q?: string;
  searchIn?: Filter;
  show?: Show;
};

/**
 * The next filter state after one dropdown changes, keeping the others where they stood.
 *
 * A key present in `next` always wins, even set to `undefined` -- FilterChip's own way of
 * saying "reset to any", which this maps back to "all". A key simply absent from `next` (the
 * dimensions that did not change) is the only case that falls back to `current`. `sort` and
 * `status` and `bucket` have no "all": unset, they go back to DEFAULT_SORT, the new rows' tab
 * and the ready rows.
 */
export function nextContributionFilters(
  current: ContributionFilters,
  next: FilterChange,
): ContributionFilters {
  return {
    status: "status" in next ? (next.status ?? "new") : current.status,
    bucket: "bucket" in next ? (next.bucket ?? "ready") : current.bucket,
    client: "client" in next ? (next.client ?? "all") : current.client,
    build: "build" in next ? next.build : current.build,
    source: current.source,
    stage: "stage" in next ? (next.stage ?? []) : current.stage,
    minSent: "minSent" in next ? next.minSent : current.minSent,
    sort: "sort" in next ? (next.sort ?? DEFAULT_SORT) : current.sort,
    q: "q" in next ? next.q : current.q,
    searchIn: "searchIn" in next ? next.searchIn : current.searchIn,
    show: "show" in next ? next.show : current.show,
  };
}

/** How many rows one page of /contributions shows. */
export const PAGE_SIZE = 100;

/** The `page` query parameter as a page number: 1 for anything that is not a positive integer. */
export function pageOf(value: unknown): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

/**
 * nextContributionFilters, turned into the href /contributions's own rows read back.
 *
 * `page` only when asked for: a filter change starts again from the first page, since the
 * page it was on may not exist in the new view. `sort` and `dir` likewise only when they
 * are not the default, so a link from before there was a choice still reads the same.
 */
export function contributionsHref(current: ContributionFilters, next: FilterChange, page = 1): string {
  const filters = nextContributionFilters(current, next);
  const params = new URLSearchParams({
    status: filters.status,
    client: filters.client,
  });
  if (filters.build) params.set("build", filters.build);
  if (filters.stage.length) params.set("stage", filters.stage.join(","));
  if (filters.minSent) params.set("sent", String(filters.minSent));
  if (filters.bucket !== "ready") params.set("bucket", filters.bucket);
  if (filters.q?.trim()) params.set("q", filters.q.trim());
  if (filters.searchIn && filters.searchIn !== "any") params.set("filter", filters.searchIn);
  if (filters.show && filters.show !== "all") params.set("show", filters.show);
  if (filters.sort.column !== DEFAULT_SORT.column || filters.sort.direction !== DEFAULT_SORT.direction) {
    params.set("sort", filters.sort.column);
    params.set("dir", filters.sort.direction);
  }
  if (page > 1) params.set("page", String(page));
  return `/contributions/${filters.source}?${params}`;
}

export function isSearchIn(value: unknown): value is Filter {
  return value === "any" || value === "npc" || value === "quest" || value === "text";
}

/**
 * A bare number is an NPC or quest id, never a substring, so "240" finds that NPC rather than
 * every line mentioning 240 gold. Words match the NPC's name, the quest's title or the text.
 */
export function matchesSearch(
  row: { text: string | null; npc: { npcId: number; npcName: string | null } | undefined; quest: QuestSummary | null },
  q: string,
  filter: Filter = "any",
): boolean {
  const query = q.trim();
  if (!query) return true;
  const needle = query.toLowerCase();
  const textHit = (row.text ?? "").toLowerCase().includes(needle);
  if (filter === "text") return textHit;

  const quest = row.quest === null || row.quest === "gossip" ? null : row.quest;
  const asNumber = /^\d+$/.test(query) ? Number(query) : null;
  if (asNumber !== null) {
    const npcHit = row.npc?.npcId === asNumber;
    const questHit = quest?.questId === asNumber;
    if (filter === "npc") return npcHit;
    if (filter === "quest") return questHit;
    return npcHit || questHit;
  }

  const npcHit = (row.npc?.npcName ?? "").toLowerCase().includes(needle);
  const questHit = (quest?.title ?? "").toLowerCase().includes(needle);
  if (filter === "npc") return npcHit;
  if (filter === "quest") return questHit;
  return npcHit || questHit || textHit;
}

/** A page's searchParams as a query string, for a redirect that keeps them. */
export function queryOf(search: Record<string, string | string[] | undefined>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    for (const one of [value].flat()) if (one !== undefined) query.append(key, one);
  }
  return query;
}
