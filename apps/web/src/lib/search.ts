/**
 * Finding lines.
 *
 * Results are a flat, paged list of lines rather than a tree of NPCs, because the corpus is
 * 17,507 lines and the useful question is often "which line says this?", not "what does this
 * NPC say?". A flat list is also the only shape that can be paged: an NPC's lines are an
 * indivisible unit, so grouping first puts a floor under how much a page can cost.
 *
 * The npc and quest filters, and the voice filter, still mean what select_lines
 * (tts_cli/select.py) means by them, so "npc 240" reads the same on the CLI and in the
 * browser; search.test.ts is what keeps the two honest. Text, race, gender, source and
 * entity-type filtering are web-only and have no CLI counterpart to stay in step with.
 */
import { DEFAULT_CLIENT_FILTER, type ClientFilter } from "./contributions/client";
import { lineMatchesClient } from "./quests/line-client";
import type { Corpus, CorpusLine } from "./corpus";
import { npcKey } from "./corpus";
import { baseLineId } from "./contributions/naming";
import { audioRelPath, fileIndexOf } from "./audio";
import { memoOn, memoOnWith } from "./memo";
import { hasNarration, narratorOnly, restoresOnlyNarration } from "./generation/narration";
import type { NpcType, Source } from "./line-fields";
import type { LineIgnore } from "./quests/ignores";
import { overrideOf, type LineOverride } from "./quests/override";
import { hasDrifted } from "./quests/override-drift";
import type { LineBroadcast } from "./broadcast/store";
import type { BroadcastStatus } from "./broadcast/status";
import { type AudioState, type StateCounts } from "./audio-state";
import { PAGE_SIZE } from "./page-size";
import { isVoiceable, unvoicedReason, type UnvoicedReason } from "./text-gate";
import { madeByFacets, madeByMatches, type MadeBy, type MadeByFacets } from "./takes/made-by";
import { recordedMatches, type LiveRecording, type Recorded } from "./recordings/live";

/** Which field the free-text query is matched against. */
export type Filter = "any" | "npc" | "quest" | "text";

/**
 * Everything that narrows the corpus, with no bearing on which slice of the result is asked
 * for. Split out from paging because the batch endpoint needs the whole match set.
 */
export type LineFilters = {
  q?: string;
  filter?: Filter;
  /**
   * Where the line's audio stands (lib/audio-state.ts). `stale` and `current` both need the
   * staleness set in the context; without it they match nothing.
   */
  state?: AudioState;
  race?: string;
  gender?: string;
  flavor?: string;
  voice?: string;
  /** Lines of any of these sources. */
  source?: Source[];
  npcType?: NpcType;
  /** A uiMapID (lib/quests/zones.ts says which zones a line is in). */
  zone?: number;
  /** Only lines carrying a capitalised <stage direction>, which a narrator reads. */
  narration?: boolean;
  /**
   * Leave out the lines the narrator reads every word of, by the voices regeneration will use.
   * Not the inverse of `narration`: an NPC's line with a stage direction in it stays.
   */
  noNarrator?: boolean;
  /**
   * Only lines the viewer's own generator can voice now: speakable text, and every voice it
   * needs exists. `state: "missing"` alone also holds the lines still waiting for either.
   * Needs `hasVoices` in the context; without it nothing matches.
   */
  voiceReady?: boolean;
  /**
   * Which clients' lines (lib/quests/line-client.ts), in the Contributions pages' bins: Era +
   * Forever when absent, the clients the site voices. A lookup by `line` finds a line whatever
   * its client, so a report or a contribution's link still reaches it.
   */
  client?: ClientFilter;
  /**
   * One line by its id, which is how a report reaches the corpus.
   *
   * Not unique, and the filter does not pretend otherwise: a gossip lineId is a hash of the
   * text, so every NPC of that race and gender saying it carries the same one. A report
   * about such a line is a report about all of them, and the triager wants to see the set.
   */
  line?: string;
  /**
   * `line` in every voice its NPCs speak it in (`{lineId}~{voice}`), not that id alone. Opt-in: a
   * report on a line that is gone must not show another NPC's voice in its place.
   */
  everyVoice?: boolean;
  /** Lines whose spoken text has been rewritten by hand. */
  overridden?: boolean;
  /**
   * Show only the lines somebody decided never to voice, which are hidden by default.
   *
   * The war-effort tallies and Blizzard's test quest: 36 lines that will never have audio,
   * and which pad every search for a gap with results nobody can act on. Hidden rather than
   * deleted because the decision is reversible and the reason is worth reading, so this is
   * how you go and read it.
   */
  ignored?: boolean;
  /**
   * Lines whose audio was made before a pronunciation it speaks was changed.
   *
   * Not a narrower `state: "stale"`, and not implied by it: a lexicon edit moves no text, so the
   * two select disjoint problems with the same audio and either can be true alone.
   */
  dirty?: boolean;
  /**
   * 'open' selects lines carrying at least one unresolved report. A value rather than a
   * boolean, and `fb` in the URL, to match the places and readables filters it mirrors.
   */
  reports?: "open";
  /**
   * Bounds on when the live take was generated, as "YYYY-MM-DD". Both include the whole of
   * the day they name, which is what picking a day off a calendar means.
   *
   * A file the app has never written has no date at all - the corpus was generated by the
   * CLI, which records nothing - and those count as generated infinitely long ago. So they
   * are always in a "before", never in an "after". That keeps "before" usable as "what have
   * I not touched since?", which is the question worth asking while 9,450 of 9,456 files
   * have no record.
   */
  generatedBefore?: string;
  generatedAfter?: string;
  /**
   * Both inclusive. A line with no known level is in no range: gossip has no quest, and some
   * quests have no level on record.
   */
  minLevel?: number;
  maxLevel?: number;
  /**
   * The player the line is heard by. A line that does not branch on the player is heard by both,
   * so it stays in: leaving it out would make "male players first" skip most of the corpus.
   */
  playerGender?: "m" | "f";
  /**
   * The live take's model, as lib/takes/made-by.ts labels it, and the id of who made it.
   * Both need `madeBy` in the context, which only somebody working in the language gets;
   * without it they match nothing.
   */
  model?: string;
  author?: string;
  /**
   * Whether a voice actor has recorded the line's file. Needs `recordings` in the context,
   * which only somebody who records in the language gets; the route drops it otherwise.
   */
  recorded?: Recorded;
  /**
   * Gossip lines by how their BroadcastText ids were found. Needs `broadcast` in the context;
   * without it nothing matches. Every other source has no ids, so it never matches.
   */
  broadcast?: BroadcastStatus;
};

/** Midnight local at the start of a "YYYY-MM-DD", or null when it is not one. */
export function dayStart(day: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = new Date(`${day}T00:00:00`);
  return Number.isNaN(at.getTime()) ? null : at.getTime();
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the corpus alone cannot say about a line: what is wrong with it, and what someone has
 * decided it should say instead.
 *
 * Passed in rather than read here, because both come from Postgres and this module is a pure
 * function of the corpus - which is what lets search.test.ts hold two corpora and no database.
 * Defaulted to empty so a caller that has neither still gets a search.
 */
export type SearchContext = {
  overrides: Map<string, LineOverride>;
  /** When each file's live take was generated, epoch ms. Absent means no record. */
  generatedAt?: Map<string, number>;
  /**
   * Files whose live take was made from different text than would be sent today. Absent
   * means nobody asked, not that every take is current.
   */
  stale?: Set<string>;
  /**
   * Files whose live take predates a change to a pronunciation it speaks, with nobody having
   * said since that it is fine. Absent means nobody asked, as with `stale`.
   */
  dirty?: Set<string>;
  /**
   * Lines nobody will voice, with the reason. Absent means the database could not be
   * reached, which shows them rather than hiding them: an outage should not silently narrow
   * the corpus, and a visible extra row is the safer way to be wrong.
   */
  ignores?: Map<string, LineIgnore>;
  /**
   * lineId -> how many reports about it are still open. The count only; the bodies are
   * behind the triage role on /reports, as they are for the other two sections.
   */
  reports?: Map<string, number>;
  /** file -> which take is live and how many there are. Public, like the other two rows'. */
  takes?: Map<string, { version: number; takes: number }>;
  /** file -> who and what made the live take. Absent for anybody not working in the language. */
  madeBy?: Map<string, MadeBy>;
  /** file -> its live voice-actor recording. Absent for anybody who does not record here. */
  recordings?: Map<string, LiveRecording>;
  /** lineId -> how its BroadcastText ids were found. Absent means nobody asked. */
  broadcast?: Map<string, Exclude<BroadcastStatus, "none">>;
  /** Absent means nobody asked, or the database could not be reached. */
  levels?: Map<number, number>;
  /** Whether the viewer's generator has every voice a text needs. Absent means nobody asked. */
  hasVoices?: (text: string, voice: string) => boolean;
  /** npcKey -> the zones players vouch an NPC stands in (lib/quests/sightings.ts), asked for by a zone filter. */
  sightings?: ReadonlyMap<string, readonly number[]>;
};

export const NO_CONTEXT: SearchContext = { overrides: new Map() };

export type SearchOptions = LineFilters & {
  offset?: number;
  limit?: number;
};

export type ResultLine = CorpusLine & {
  /** Unique row identity. See rowKeys - lineId is not unique, and neither is much else. */
  key: string;
  hasAudio: boolean;
  audioPath: string;
  /** How many reports about this line are still open. Zero when nobody has said anything. */
  reportsOpen: number;
  /**
   * The live take of this line's file, and how many takes it has. Null when none is
   * recorded, which means the line has never been generated. Shaped like the places and
   * readables rows' `take` for the same reason the Audio column is shaped like theirs.
   */
  take: { version: number; takes: number } | null;
  /** The live take was cut from text that has since changed. */
  stale: boolean;
  /**
   * The live take was cut before a pronunciation it speaks was changed, and nobody has
   * said since that it is fine. Orthogonal to `stale`: a lexicon edit moves no text.
   */
  dirty: boolean;
  /** The rewritten spoken text, or null. `text` stays what the corpus says. */
  override: string | null;
  /**
   * Set when the original has changed since the override was saved, naming where the override is
   * stored: a voice's row inherits its line's, so not always this row.
   */
  driftedOverride: { file: string; lineId: string } | null;
  /**
   * Whether this line would be voiced *now*, which `generatable` cannot answer: that flag was
   * computed in Python from text nobody could edit yet, so an override that strips a stage
   * direction makes a line voiceable without moving it.
   */
  voiceable: boolean;
  /** Carries a capitalised <stage direction>, so it regenerates as two-voice dialogue. */
  narration: boolean;
  /**
   * The override only puts stage directions back and changed no words, so this is not a
   * rewrite anyone should be asked to review.
   */
  narrationRestored: boolean;
  /** Why this line will never be voiced, or null. Set only when the row is one of them. */
  ignored: string | null;
  /** Who and what made the live take. Null with no take, or when the viewer may not know. */
  madeBy: MadeBy | null;
  /**
   * The file's live voice-actor recording, or null when nobody has recorded it. Absent for
   * anybody who does not record in the language, which is how the row knows to leave the
   * column out.
   */
  recording?: LiveRecording | null;
  /**
   * The speaker's direction as the reading team voices the language, stored form. The NPC's, not
   * the file's: a file shared with an NPC directed otherwise is voiced without it. Absent when
   * there is none, or the viewer does not work in the language.
   */
  npcDirection?: string;
  /** The BroadcastText ids a gossip line speaks. Absent on every other source. */
  broadcast?: LineBroadcast[];
  /** Gossip: the other lines of its moment (broadcast/store.ts momentSiblingsFor). */
  moment?: string[];
};

export type SearchResult = {
  /** This page only. */
  lines: ResultLine[];
  /** Matching lines across every page. */
  total: number;
  /** For the audio buttons; see StateCounts. Outdated and up to date read zero without `context.stale`. */
  counts: StateCounts;
  offset: number;
  limit: number;
  /** What the model and author chips offer. Absent when the context carried no `madeBy`. */
  madeBy?: MadeByFacets;
  /**
   * The viewer records in this language, so every row carries `recording` and the page draws
   * the voice actor column. The server's answer rather than a grant check in the browser,
   * for the reason components/MadeBy.tsx gives.
   */
  recordable?: true;
};

/**
 * One unit of work in a batch regeneration.
 *
 * Deliberately not a ResultLine: a batch is the whole match set, which can be every line in
 * the corpus, and sending `text` and `originalText` for 17,507 of them to decide what a
 * button should cost is megabytes spent on two numbers and a label.
 */
export type BatchLine = {
  lineId: string;
  audioPath: string;
  npcName: string;
  voice: string;
  /** text.length, which is all the cost estimate needs. */
  characters: number;
  /** Enough of the line to recognise it in the progress readout. */
  preview: string;
};

/** Why a matched line is not a job of its own. */
export type BatchSkip = UnvoicedReason | "voice-missing" | "shared-file";

/**
 * The lines a batch would actually generate, plus a count of the matched lines that did not
 * become a job, by reason.
 *
 * Deduplicated by audio file, because 1,076 files in the corpus are spoken by more than one
 * NPC and generating a shared file twice would pay for it twice and leave the second take
 * live. Lines the generator never voices are dropped here rather than failed one by one.
 */
export function batchPlan(
  lines: CorpusLine[],
  overrides: Map<string, LineOverride> = NO_CONTEXT.overrides,
  missingVoice: (text: string, voice: string) => boolean = () => false,
): { jobs: BatchLine[]; skipped: Partial<Record<BatchSkip, number>> } {
  const byFile = new Map<string, BatchLine>();
  const skipped: Partial<Record<BatchSkip, number>> = {};
  const skip = (why: BatchSkip) => (skipped[why] = (skipped[why] ?? 0) + 1);
  for (const line of lines) {
    const audioPath = audioRelPath(line);
    // The effective text, so the estimate prices what will actually be sent and a rescued
    // line is not quietly dropped from the batch that was quoted for it.
    const text = overrideOf(overrides, audioPath)?.text ?? line.text;
    const unvoiced = unvoicedReason(line, text);
    if (unvoiced) {
      skip(unvoiced);
      continue;
    }
    if (missingVoice(text, line.voice)) {
      skip("voice-missing");
      continue;
    }
    if (byFile.has(audioPath)) {
      skip("shared-file");
      continue;
    }
    byFile.set(audioPath, {
      lineId: line.lineId,
      audioPath,
      npcName: line.npcName,
      voice: line.voice,
      characters: text.length,
      preview: text.slice(0, 80),
    });
  }
  return { jobs: [...byFile.values()], skipped };
}

const keyCache = new WeakMap<Corpus, Map<CorpusLine, string>>();

/**
 * A unique key per corpus line, for React and for addressing a row in the DOM.
 *
 * Position in the corpus, because nothing carried by a line is unique. lineId is not: a
 * gossip lineId is a hash of the text, so every NPC of that race and gender saying it shares
 * one. Adding the NPC and the quest is not enough either - 141 quest lines in the corpus
 * share an NPC, a quest id, a source *and* an mp3 with another line whose text differs, and
 * those are indistinguishable by any field at all.
 *
 * Grouping by NPC used to hide all of this. A flat list cannot.
 *
 * Keyed off the corpus object rather than a module global so a test can hold two.
 */
export function rowKeys(corpus: Corpus): Map<CorpusLine, string> {
  let keys = keyCache.get(corpus);
  if (!keys) {
    keys = new Map(corpus.lines.map((line, index) => [line, `${line.lineId}#${index}`]));
    keyCache.set(corpus, keys);
  }
  return keys;
}

function matches(line: CorpusLine, q: string, filter: Filter): boolean {
  const needle = q.toLowerCase();
  const textHit = line.text.toLowerCase().includes(needle);
  if (filter === "text") return textHit;

  // A bare number is an id lookup, not a substring: this is what the CLI means by it, and
  // "240" finding every line that mentions 240 gold would bury the NPC you asked for.
  const asNumber = /^\d+$/.test(q) ? Number(q) : null;
  if (asNumber !== null) {
    const npcHit = line.npcId === asNumber;
    const questHit = line.questId === asNumber;
    if (filter === "npc") return npcHit;
    if (filter === "quest") return questHit;
    return npcHit || questHit;
  }

  const npcHit = line.npcName.toLowerCase().includes(needle);
  const questHit = (line.questTitle ?? "").toLowerCase().includes(needle);
  if (filter === "npc") return npcHit;
  if (filter === "quest") return questHit;
  return npcHit || questHit || textHit;
}

/**
 * Display order.
 *
 * Deterministic first of all, because paging a list whose order can shift would drop and
 * repeat rows between pages. Within that, an NPC's lines stay adjacent and their quests stay
 * together, so the flat list still reads like a conversation rather than a shuffled index.
 * Gossip sorts after every quest, where the old gossip group also sat.
 */
function order(a: CorpusLine, b: CorpusLine): number {
  return (
    a.npcName.localeCompare(b.npcName) ||
    npcKey(a).localeCompare(npcKey(b)) ||
    // U+FFFF, so a null quest title (gossip) sorts after any real one.
    (a.questTitle ?? "￿").localeCompare(b.questTitle ?? "￿") ||
    a.lineId.localeCompare(b.lineId)
  );
}

/**
 * Every line the filters admit, unpaged and in display order.
 *
 * Exported because regenerating "everything matching" acts on the whole set, not the page
 * someone happens to be looking at.
 */
export function matchingLines(
  corpus: Corpus,
  store: Set<string>,
  {
    q = "",
    filter = "any",
    state,
    race,
    gender,
    flavor,
    voice,
    source,
    npcType,
    zone,
    client = DEFAULT_CLIENT_FILTER,
    narration = false,
    noNarrator = false,
    voiceReady = false,
    line: lineId,
    everyVoice = false,
    overridden,
    dirty = false,
    ignored = false,
    reports,
    generatedBefore,
    generatedAfter,
    model,
    author,
    recorded,
    broadcast,
    minLevel,
    maxLevel,
    playerGender,
  }: LineFilters = {},
  {
    overrides,
    generatedAt,
    stale,
    dirty: dirtyOf,
    ignores,
    reports: reportsOf,
    madeBy,
    recordings,
    broadcast: broadcastOf,
    levels,
    sightings,
    hasVoices,
  }: SearchContext = NO_CONTEXT,
): CorpusLine[] {
  const query = q.trim();

  let lines = corpus.lines;
  // One line by its id is a lookup, not a search: the defaults that hide ignored
  // lines would make a report about such a line read as "the corpus dropped it".
  const lookup = Boolean(lineId);
  // First, and whichever way round: a line nobody will voice is not an answer to any other
  // question either, so every count and every "regenerate everything matching" is computed
  // over a corpus without them unless they are what was asked for.
  if (ignores?.size && (ignored || !lookup)) {
    lines = ignored
      ? lines.filter((line) => ignores.has(baseLineId(line.lineId)))
      : lines.filter((line) => !ignores.has(baseLineId(line.lineId)));
  }
  if (query) lines = lines.filter((line) => matches(line, query, filter));
  if (state) {
    const stateOf = audioStates(store, stale);
    lines = lines.filter((line) => stateOf(line) === state);
  }
  if (race) lines = lines.filter((line) => line.race === race);
  if (gender) lines = lines.filter((line) => line.gender === gender);
  if (flavor) lines = lines.filter((line) => line.flavor === flavor);
  if (playerGender) lines = lines.filter((line) => line.playerGender === null || line.playerGender === playerGender);
  if (voice) lines = lines.filter((line) => line.voice === voice);
  if (source?.length) lines = lines.filter((line) => source.includes(line.source));
  if (client !== "all" && !lineId) lines = lines.filter((line) => lineMatchesClient(line, client));
  if (npcType) lines = lines.filter((line) => line.npcType === npcType);
  if (zone !== undefined) {
    // The speakers vouched for in the zone, gathered once rather than looked up and scanned per line.
    const inZone = new Set([...(sightings ?? [])].flatMap(([npc, zones]) => (zones.includes(zone) ? [npc] : [])));
    lines = lines.filter((line) => inZone.has(npcKey(line)));
  }
  // The *effective* text, matching the chip on the row and the text regeneration will send.
  // Reading line.text instead hid every line whose direction was restored by an override -
  // which is 314 of them, and the ones most worth finding.
  const textOf = (line: CorpusLine) => overrideOf(overrides, audioRelPath(line))?.text ?? line.text;
  if (narration) lines = lines.filter((line) => hasNarration(textOf(line)));
  if (noNarrator) lines = lines.filter((line) => !narratorOnly(line.voice, textOf(line)));
  if (voiceReady) {
    lines = lines.filter((line) => {
      const text = textOf(line);
      return isVoiceable(line, text) && (hasVoices?.(text, line.voice) ?? false);
    });
  }
  // An id the corpus no longer carries matches nothing rather than everything, because a
  // report about a dropped line must not read as "here it is".
  if (lineId && everyVoice) lines = lines.filter((line) => baseLineId(line.lineId) === baseLineId(lineId));
  else if (lineId) lines = lines.filter((line) => line.lineId === lineId);
  // Absent `dirty` means nobody asked, so nothing matches rather than everything - the
  // argument the line above makes, for the same reason.
  if (dirty) lines = lines.filter((line) => dirtyOf?.has(audioRelPath(line)) ?? false);
  // Absent counts mean the database was not reached, and "which lines are reported?" has
  // the same honest answer without the data as the two above: none.
  if (reports === "open") lines = lines.filter((line) => (reportsOf?.get(line.lineId) ?? 0) > 0);
  // A restoration is not a rewrite: it puts a stripped stage direction back and changes no
  // words, so it does not belong in a list of lines someone rewrote by hand.
  if (overridden) {
    lines = lines.filter((line) => {
      const override = overrideOf(overrides, audioRelPath(line))?.text;
      return override !== undefined && !restoresOnlyNarration(override, line.text);
    });
  }

  // A file with no record counts as generated infinitely long ago, so it passes every
  // "before" and fails every "after". An unparseable bound is dropped rather than matching
  // nothing, for the same reason search-request.ts drops an unknown facet.
  const before = generatedBefore ? dayStart(generatedBefore) : null;
  if (before !== null) {
    // Through the end of the named day, which is what picking it off a calendar means.
    const until = before + DAY_MS;
    lines = lines.filter((line) => {
      const at = generatedAt?.get(audioRelPath(line));
      return at === undefined || at < until;
    });
  }

  const after = generatedAfter ? dayStart(generatedAfter) : null;
  if (after !== null) {
    lines = lines.filter((line) => {
      const at = generatedAt?.get(audioRelPath(line));
      return at !== undefined && at >= after;
    });
  }

  if (model || author) {
    lines = lines.filter((line) => madeByMatches(madeBy?.get(audioRelPath(line)), { model, author }));
  }
  if (recorded) lines = lines.filter((line) => recordedMatches(recordings?.get(audioRelPath(line)), recorded));
  if (broadcast) {
    lines = broadcastOf
      ? lines.filter((line) => line.source === "gossip" && (broadcastOf.get(line.lineId) ?? "none") === broadcast)
      : [];
  }
  // Absent `levels` matches nothing: a batch posts these same filters, and an outage must not
  // widen "regenerate level 1 to 10" into every line.
  if (minLevel !== undefined || maxLevel !== undefined) {
    lines = lines.filter((line) => {
      const level = line.questId === null ? undefined : levels?.get(line.questId);
      return level !== undefined && level >= (minLevel ?? 0) && level <= (maxLevel ?? Infinity);
    });
  }

  return [...lines].sort(order);
}

const statesKey = Symbol.for("spoken.quests-audio-states");

/**
 * Each line's audio state, for the state filter and the counts beside it alike, or null for one
 * in none: it has audio nobody asked the staleness of.
 *
 * Absent `stale` means nobody asked for it, so nothing is stale rather than everything: the
 * honest answer to "which audio is out of date?" without the data is none, not all. Current
 * needs the same set, for the same reason.
 *
 * Remembered per line: an unfiltered search counts the state of every line in the corpus.
 */
function audioStates(
  store: Set<string>,
  stale: Set<string> | undefined,
): (line: CorpusLine) => AudioState | null {
  // Kept on `stale` where there is one: each team has its own, so no team evicts another's.
  const states = memoOnWith(statesKey, stale ?? store, [store], () => new WeakMap<CorpusLine, AudioState | null>());
  return (line) => {
    let state = states.get(line);
    if (state === undefined) {
      const file = audioRelPath(line);
      if (stale?.has(file)) state = "stale";
      else if (store.has(file)) state = stale ? "current" : null;
      else state = line.skipReason === "untranslated" ? "untranslated" : "missing";
      states.set(line, state);
    }
    return state;
  };
}

const madeByFacetsKey = Symbol.for("spoken.quests-made-by-facets");

const facetsOf = (madeBy: Map<string, MadeBy>) => memoOn(madeByFacetsKey, madeBy, () => madeByFacets(madeBy.values()));

export function search(
  corpus: Corpus,
  store: Set<string>,
  { offset = 0, limit = PAGE_SIZE, ...filters }: SearchOptions = {},
  context: SearchContext = NO_CONTEXT,
): SearchResult {
  // Matched once without the state, which the counts ignore, and narrowed after: filtering
  // keeps the order, so the corpus is neither filtered nor sorted twice.
  const unstated = matchingLines(corpus, store, { ...filters, state: undefined }, context);
  const { state } = filters;
  const stateOf = audioStates(store, context.stale);
  const all = state ? unstated.filter((line) => stateOf(line) === state) : unstated;
  const counts: StateCounts = { all: unstated.length, untranslated: 0, missing: 0, stale: 0, current: 0 };
  for (const line of unstated) {
    const each = stateOf(line);
    if (each) counts[each]++;
  }
  const keys = rowKeys(corpus);

  const start = Math.max(0, Math.floor(offset));
  const lines = all.slice(start, start + limit).map((line) => {
    const audioPath = audioRelPath(line);
    const own = overrideOf(context.overrides, audioPath);
    const override = own?.text ?? null;
    return {
      ...line,
      key: keys.get(line)!,
      hasAudio: store.has(audioPath),
      audioPath,
      reportsOpen: context.reports?.get(line.lineId) ?? 0,
      take: context.takes?.get(audioPath) ?? null,
      // From the context when it was asked for -- a filter on either needs the whole set.
      // The search route fills in the page otherwise; see there.
      stale: context.stale?.has(audioPath) ?? false,
      dirty: context.dirty?.has(audioPath) ?? false,
      override,
      // Where no line names the override's file any more, keeping it saves to this row's own.
      driftedOverride:
        own && hasDrifted(own, line.text)
          ? { file: fileIndexOf(corpus).has(own.file) ? own.file : audioPath, lineId: own.lineId }
          : null,
      voiceable: isVoiceable(line, override ?? line.text),
      narration: hasNarration(override ?? line.text),
      narrationRestored: override !== null && restoresOnlyNarration(override, line.text),
      ignored: context.ignores?.get(baseLineId(line.lineId))?.reason ?? null,
      madeBy: context.madeBy?.get(audioPath) ?? null,
      ...(context.recordings && { recording: context.recordings.get(audioPath) ?? null }),
    };
  });

  return {
    lines,
    total: all.length,
    counts,
    offset: start,
    limit,
    ...(context.madeBy && { madeBy: facetsOf(context.madeBy) }),
    ...(context.recordings && { recordable: true as const }),
  };
}
