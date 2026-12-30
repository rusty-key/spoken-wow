/**
 * What a batch holds, and how it is queued. The site's Regenerate button and the API's
 * generate endpoint both come through here, so the API cannot queue what the button could not.
 *
 * A plan is only the derivation: nothing here writes until `queuePlan`.
 */
import { NextResponse } from "next/server";

import { recordActivity } from "@/lib/activity/store";
import { broadcastStatuses } from "@/lib/broadcast/store";
import { baseLineId } from "@/lib/contributions/naming";
import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";
import { barkCatalogue } from "@/lib/barks/catalogue";
import { catalogue as bossCatalogue } from "@/lib/bosses/catalogue";
import { catalogue as zoneCatalogue } from "@/lib/places/catalogue";
import { catalogue as bookCatalogue } from "@/lib/readables/catalogue";
import { corpus } from "@/lib/quests/catalogue";
import { searchContext } from "@/lib/quests/context";
import { recordingsFor } from "@/lib/recordings/store";
import { batchPlan, dayStart, matchingLines, type LineFilters } from "@/lib/search";
import { AUDIO_STATES } from "@/lib/audio-state";
import { CLIENT_FILTERS } from "@/lib/contributions/client";
import { filtersFromParams, needsDirty, needsLevels, needsStale } from "@/lib/search-request";
import type { Source } from "@/lib/sections";
import { planStories } from "@/lib/stories/plan";
import { deletingResponse } from "@/lib/teams/deleting";
import { pinnedVoices } from "@/lib/voices/pins";

import { requireApiKey } from "./authz";
import { observedFishRate, observedRate } from "./calibration";
import { estimate, type Estimate, type Rate } from "./billing";
import { queueWorker } from "./boot";
import type { Preference } from "./preference";
import { createBatch, enqueue, type QueueEntry } from "./queue";
import { refusalResponse, storageRefusal } from "@/lib/blobs/keep";
import { gameOf } from "@/lib/teams/store";
import type { Provider } from "./speakers/speaker";
import { knownRoster, missingVoiceFor, voicesFor } from "./voice-ready";

export type Plan = {
  jobs: QueueEntry[];
  /** Lines (or ids) that matched, before any was dropped. */
  matched: number;
  /** Matched lines that did not become jobs, by reason. */
  dropped: Record<string, number>;
  /** Ids found nowhere. Quests as `id`, or `id#variant` when the variant is above 0. */
  unknown: string[];
};

export function linesForItems(
  lines: readonly CorpusLine[],
  items: readonly { id: string; variant: number }[],
): { lines: CorpusLine[]; unknown: string[] } {
  const wanted = new Map<string, Set<number>>();
  for (const { id, variant } of items) {
    const set = wanted.get(id) ?? new Set<number>();
    set.add(variant);
    wanted.set(id, set);
  }
  const found = new Set<string>();
  const matched = lines.filter((line) => {
    const id = baseLineId(line.lineId);
    const variant = line.variant ?? 0;
    if (!wanted.get(id)?.has(variant)) return false;
    found.add(`${id}\u0000${variant}`);
    return true;
  });
  const unknown = items
    .filter(({ id, variant }) => !found.has(`${id}\u0000${variant}`))
    .map(({ id, variant }) => (variant > 0 ? `${id}#${variant}` : id));
  return { lines: matched, unknown: [...new Set(unknown)] };
}

/** A line in a voice `userId` pinned is a fish.audio job in whatever batch of theirs it falls in. */
async function pinnedFor(lang: Lang, provider: Provider, userId: string): Promise<Set<string>> {
  return provider === "fish" ? new Set<string>() : pinnedVoices(lang, userId);
}

function questPlan(
  lines: CorpusLine[],
  overrides: Parameters<typeof batchPlan>[1],
  pinned: Set<string>,
  missingVoice: Parameters<typeof batchPlan>[2],
): Plan {
  const { jobs, skipped } = batchPlan(lines, overrides, missingVoice);
  return {
    // BatchLine calls it audioPath and the queue calls it file: a job is one mp3 on either side.
    jobs: jobs.map((job) => ({
      lineId: job.lineId,
      file: job.audioPath,
      npcName: job.npcName,
      preview: job.preview,
      characters: job.characters,
      provider: pinned.has(job.voice) ? "fish" : undefined,
    })),
    matched: lines.length,
    dropped: skipped,
    unknown: [],
  };
}

/** Every key `filtersFromParams` reads. */
export const FILTER_KEYS = new Set([
  "q", "filter", "state", "missing", "outdated", "race", "gender", "flavor", "voice", "source", "type",
  "narration", "nonarrator", "ready", "client", "line", "voices", "overridden", "ignored", "dirty", "fb", "before", "after",
  "model", "author", "rec", "bt", "minLevel", "maxLevel", "playerGender", "zone",
]);
/** Keys an Explorer URL carries that mean nothing to a batch. */
const EXPLORER_ONLY = new Set(["page"]);
const FLAGS = ["narration", "nonarrator", "ready", "voices", "overridden", "ignored", "dirty", "missing", "outdated"];

/**
 * For the API only: the button's derivation drops what it does not understand, which for a typed
 * query would quietly widen the batch to the whole language. Here a key nobody reads, or a value
 * that matches nothing, is named instead. A null error comes with the parsed filters, for
 * planQuestsByFilters to reuse.
 */
export async function filterError(
  query: string,
  lang: Lang,
): Promise<{ error: string } | { error: null; filters: LineFilters }> {
  const params = new URLSearchParams(query.startsWith("?") ? query.slice(1) : query);
  for (const key of params.keys()) {
    if (EXPLORER_ONLY.has(key)) continue;
    if (!FILTER_KEYS.has(key)) {
      return {
        error: `unknown filter ${key}: filters is an Explorer query string, and ${
          key === "lang" ? "the language comes from the token" : "this one is not read"
        }`,
      };
    }
    // Parsing reads the first value only.
    if (params.getAll(key).length > 1) return { error: `${key} is given twice: a filter takes one value` };
    // The recordings are read for the session's viewer, and a token has none, so the filter
    // would be dropped and the batch would take the unrecorded lines too.
    if (key === "rec" && params.get(key) !== "") return { error: "rec needs a site session; it is not available to tokens" };
  }
  const parsed = await filtersFromParams(params, lang);
  // Every element of the one list filter: parsing drops the unknown ones and keeps the rest.
  const kept: readonly string[] = parsed.source ?? [];
  const badSource = (params.get("source") ?? "").split(",").find((value) => value !== "" && !kept.includes(value));
  if (badSource !== undefined) return { error: `source=${badSource} is not a valid value` };
  const parsedTo: Record<string, unknown> = {
    filter: parsed.filter === "any" && params.get("filter") !== "any" ? undefined : parsed.filter,
    // `state` itself, which parsing would let the legacy missing and outdated flags stand in for.
    state: (AUDIO_STATES as readonly string[]).includes(params.get("state") ?? "") ? true : undefined,
    race: parsed.race,
    gender: parsed.gender,
    flavor: parsed.flavor,
    voice: parsed.voice,
    source: parsed.source,
    type: parsed.npcType,
    client: (CLIENT_FILTERS as readonly string[]).includes(params.get("client") ?? "") ? parsed.client : undefined,
    fb: parsed.reports,
    rec: parsed.recorded,
    bt: parsed.broadcast,
    minLevel: parsed.minLevel,
    maxLevel: parsed.maxLevel,
    playerGender: parsed.playerGender,
    zone: parsed.zone,
    before: dayStart(params.get("before") ?? "") === null ? undefined : true,
    after: dayStart(params.get("after") ?? "") === null ? undefined : true,
  };
  for (const [key, value] of Object.entries(parsedTo)) {
    const given = params.get(key);
    if (given !== null && given !== "" && value === undefined) return { error: `${key}=${given} is not a valid value` };
  }
  for (const key of FLAGS) {
    const given = params.get(key);
    if (given !== null && given !== "1" && given !== "0") return { error: `${key}=${given} is not a valid value: use 1` };
  }
  return { error: null, filters: parsed };
}

/** `parsed` is `filters` already parsed, by filterError. Throws VoicesUnread under `ready`. */
export async function planQuestsByFilters(
  filters: string,
  lang: Lang,
  provider: Provider,
  userId: string,
  parsed?: LineFilters,
): Promise<Plan> {
  parsed ??= await filtersFromParams(new URLSearchParams(filters), lang);
  const [catalogue, { voiced, context }, recordings, broadcast, pinned, missingVoice, hasVoices] = await Promise.all([
    corpus(lang),
    // Behind `regenerate`, which is working in the language, so the model and author
    // filters narrow the batch exactly as they narrowed the page it was quoted from.
    searchContext(needsStale(parsed), needsDirty(parsed), lang, true, needsLevels(parsed)),
    // The recorded filter, as /api/quests/search/lines narrowed the quote.
    parsed.recorded ? recordingsFor("quests", lang) : undefined,
    parsed.broadcast ? gameOf(lang).then(broadcastStatuses) : undefined,
    pinnedFor(lang, provider, userId),
    // The voice-ready filter has already left out every line this would.
    parsed.voiceReady ? undefined : missingVoiceFor(userId, lang, provider),
    parsed.voiceReady ? voicesFor(userId, lang, provider) : undefined,
  ]);
  if (!recordings) parsed = { ...parsed, recorded: undefined };
  const lines = matchingLines(catalogue, voiced, parsed, { ...context, recordings, broadcast, hasVoices });
  // The same overrides the estimate was built from, so what is queued is what was quoted.
  return questPlan(lines, context.overrides, pinned, missingVoice);
}

export async function planQuestsByItems(
  items: readonly { id: string; variant: number }[],
  lang: Lang,
  provider: Provider,
  userId: string,
): Promise<Plan> {
  const [catalogue, defaults, pinned, missingVoice, { voiced, context }] = await Promise.all([
    corpus(lang),
    filtersFromParams(new URLSearchParams(), lang),
    pinnedFor(lang, provider, userId),
    missingVoiceFor(userId, lang, provider),
    // A bare query string sets neither a state nor a level, so the default view needs neither
    // staleness nor levels, and the context need not wait for the defaults.
    searchContext(false, false, lang, true, false),
  ]);
  const { lines: narrowed, unknown } = linesForItems(catalogue.lines, items);
  // The default view, but for every client: an item is one the caller named, so only a line
  // nobody voices (an ignore) is hidden, and batchPlan says why the rest drops.
  const filters = { ...defaults, client: "all" as const };
  const lines = matchingLines({ lines: narrowed }, voiced, filters, context);
  const hidden = narrowed.length - lines.length;
  const plan = questPlan(lines, context.overrides, pinned, missingVoice);
  return {
    ...plan,
    matched: narrowed.length,
    dropped: { ...plan.dropped, ...(hidden > 0 ? { hidden } : {}) },
    unknown,
  };
}

type Planned = { job: QueueEntry } | { drop: string };

/**
 * The entries are looked up rather than trusted from the body: what is queued is what exists, and
 * an id nobody recognises is dropped rather than becoming a job that can only fail.
 */
function planEntries<T extends { id: string }>(entries: readonly T[], ids: string[], plan: (entry: T) => Planned): Plan {
  const wanted = new Set(ids);
  const dropped: Record<string, number> = {};
  const jobs: QueueEntry[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!wanted.has(entry.id)) continue;
    seen.add(entry.id);
    const planned = plan(entry);
    if ("drop" in planned) dropped[planned.drop] = (dropped[planned.drop] ?? 0) + 1;
    else jobs.push(planned.job);
  }
  return { jobs, matched: seen.size, dropped, unknown: [...new Set(ids.filter((id) => !seen.has(id)))] };
}

export async function planCatalogue(
  section: Source,
  ids: string[],
  lang: Lang,
  provider: Provider,
  userId: string,
): Promise<Plan> {
  switch (section) {
    case "places":
      return planEntries(await zoneCatalogue(lang), ids, (entry) =>
        entry.spoken.trim() === ""
          ? { drop: "no-text" }
          : {
              job: {
                lineId: entry.id,
                file: entry.file,
                // There is no NPC here; the zone's name labels the progress readout.
                npcName: entry.zoneName,
                preview: entry.short || entry.full.slice(0, 120),
                characters: entry.spoken.length,
              },
            },
      );
    case "readables":
      return planEntries(await bookCatalogue(lang), ids, (page) => {
        if (!page.generatable) return { drop: "not-generatable" };
        if (page.spoken.trim() === "") return { drop: "no-text" };
        return {
          job: {
            lineId: page.id,
            file: page.file,
            npcName: page.pageCount > 1 ? `${page.title} (${page.pageNumber}/${page.pageCount})` : page.title,
            preview: page.spoken.slice(0, 120),
            characters: page.spoken.length,
          },
        };
      });
    // Quests lines are planned by filters; the ones queued by id are barks.
    case "quests": {
      // A pin moves quest lines only, so a bark needs its voice in the chosen generator.
      const [barks, roster] = await Promise.all([barkCatalogue(lang), knownRoster(userId, lang, provider)]);
      return planEntries(barks, ids, (entry) => {
        if (!entry.voice || !entry.file) return { drop: "no-voice" };
        if (roster && !roster.has(entry.voice)) return { drop: "voice-missing" };
        if (entry.text.trim() === "") return { drop: "no-text" };
        return {
          job: {
            lineId: entry.id,
            file: entry.file,
            npcName: `${entry.type} ${entry.kind}`,
            preview: entry.text.slice(0, 120),
            characters: entry.text.length,
          },
        };
      });
    }
    case "stories":
      // Only the clips that still need it: a batch may have voiced some since they were quoted.
      return planStories({ ids, only: "needed" }, lang, provider, userId);
    case "bosses":
      return planEntries(await bossCatalogue(lang), ids, (entry) => {
        if (entry.text === null || entry.spoken === null || entry.spoken.trim() === "") return { drop: "no-text" };
        return {
          job: {
            lineId: entry.id,
            file: entry.file,
            npcName: entry.name,
            preview: entry.text.slice(0, 120),
            characters: entry.spoken.length,
          },
        };
      });
  }
}

/**
 * Queue a plan as one batch, on the provider fixed here. A job pinned to fish.audio needs that
 * key too, checked before any row exists.
 */
export async function queuePlan(args: {
  plan: Plan;
  section: Source;
  lang: Lang;
  userId: string;
  provider: Provider;
  label: string;
  tokenId?: string;
}): Promise<{ batchId: string; queued: number; alreadyQueued: number } | Response> {
  const { plan, section, lang, userId, provider, label, tokenId } = args;
  if (plan.jobs.length === 0) {
    return NextResponse.json(
      { error: "nothing to regenerate", kind: "bad-request", unknown: plan.unknown },
      { status: 400 },
    );
  }

  // Before any row: a team that must keep its own storage and has none, or whose bucket is
  // failing, spends nothing more until that is fixed.
  const refused = await storageRefusal(lang);
  if (refused) return refusalResponse(refused);

  if (provider !== "fish" && plan.jobs.some((job) => job.provider === "fish")) {
    const { denied } = await requireApiKey(userId, "fish");
    if (denied) return denied;
  }

  let batchId: string;
  let queued: number;
  let skipped: number;
  // A deletion can start between the batch and its jobs, and refuses the jobs then.
  try {
    batchId = await createBatch(label, userId, section, lang);
    ({ queued, skipped } = await enqueue(batchId, plan.jobs, section, lang, provider));
  } catch (error) {
    const deleting = deletingResponse(error, { kind: "team-deleting" });
    if (deleting) return deleting;
    throw error;
  }
  // One row for the whole batch, however many lines it holds.
  await recordActivity({
    kind: "batch.queued",
    lang,
    source: section,
    subject: batchId,
    actorId: userId,
    detail: { batchId, label, count: queued, ...(tokenId ? { apiTokenId: tokenId } : {}) },
  });
  // The loop is on a two-second idle tick; waiting that out would be the most visible part.
  queueWorker()?.nudge();
  return { batchId, queued, alreadyQueued: skipped };
}

// The collaborator's own machine bills nobody.
const VOICESTUDIO_RATE: Rate = { rate: 0, unit: "usd", samples: 0, modelId: null };

/** The quote for a plan, priced like the Regenerate dialog, one entry per provider it uses. */
export async function estimatePlan(
  plan: Plan,
  preference: Preference,
  lang: Lang,
  provider: Provider,
): Promise<Partial<Record<Provider, Estimate>>> {
  const byProvider = new Map<Provider, QueueEntry[]>();
  for (const job of plan.jobs) {
    const key = job.provider ?? provider;
    const group = byProvider.get(key);
    if (group) group.push(job);
    else byProvider.set(key, [job]);
  }
  const priced = await Promise.all(
    [...byProvider].map(async ([key, jobs]) => {
      const rate: Rate =
        key === "voicestudio"
          ? VOICESTUDIO_RATE
          : key === "fish"
            ? await observedFishRate(preference.fish.model, lang)
            : await observedRate(preference.elevenlabs.modelId);
      return [key, estimate(jobs, rate)] as const;
    }),
  );
  return Object.fromEntries(priced);
}
