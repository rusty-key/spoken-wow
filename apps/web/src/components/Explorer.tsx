"use client";

import { useSounding } from "@/components/useSounding";
import { TranslateDialog, type TranslateSubject } from "@/components/TranslateDialog";
import { isTypingTarget } from "@/lib/keyboard";
import { useLang, usePlace } from "@/components/LangProvider";
import { BASE_LANG, withLang } from "@/lib/lang";
import { clientFilterOf, DEFAULT_CLIENT_FILTER } from "@/lib/contributions/client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import LineRow, { newSpeaker, SpeakerHeader } from "./LineRow";
import { BatchGenerate } from "@/components/catalogue/RowParts";
import Key from "./Key";
import Pagination from "./Pagination";
import Player from "./Player";
import AddSpeakerDialog from "./AddSpeakerDialog";
import { useDeleteLine } from "./DeleteLineDialog";
import { useRemovals } from "./useRemovals";
import IgnoreDialog from "./IgnoreDialog";
import ReportDialog from "./ReportDialog";
import OverrideDialog from "./OverrideDialog";
import QuestTextDialog from "./QuestTextDialog";
import RegenerateDialog, { type PendingBatch } from "./RegenerateDialog";
import RegenerationPanel from "./RegenerationPanel";
import SearchBar from "./SearchBar";
import { Loading, Refreshing } from "@/components/Loading";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { audioStateFromParams } from "@/lib/audio-state";
import { useSession } from "@/lib/auth-client";
import RecordingDropZone from "@/components/RecordingDropZone";
import { RECORDED, type Recorded } from "@/lib/recordings/live";
import { BROADCAST_STATUSES } from "@/lib/broadcast/status";
import type { Facets } from "@/lib/facets";
import { levelFromParam, sourcesFromParam } from "@/lib/line-fields";
import { NARRATOR_VOICE } from "@/lib/generation/narration";
import { absentVoice } from "@/lib/generation/needed-voice";
import { PROVIDER_NAME } from "@/lib/generation/providers";
import { isS3FishModel, layoutOf } from "@/lib/generation/layout";
import {
  fetchBatchJobs,
  fetchGenerationStatus,
  fetchQueue,
  queueBatch,
  regenerate,
  stopQueue,
  type GenerationStatusResponse,
  type QueueSnapshot,
} from "@/lib/generation/client";
import { estimate as estimateBatch, LIST_RATE } from "@/lib/generation/billing";
import { useClearDirty } from "@/lib/generation/use-clear-dirty";
import { useCan } from "@/components/useCan";
import { useHistoryMode } from "@/components/useHistoryMode";
import { canConfigureGeneration, isAdmin } from "@/lib/permissions";
import { isVoiceable } from "@/lib/text-gate";
import { fill } from "@/lib/site-text/format";
import { isModelVoice } from "@/lib/voices/voices";
import type { Filter, LineFilters, ResultLine, SearchResult } from "@/lib/search";
import { fetchRows, patchRows } from "@/lib/row-refresh";
import { type Pending, receive, target, write } from "@/lib/url-echo";
import { triages } from "@/lib/reports/reports";

/** What a line's Regenerate button is doing, keyed by lineId. */
export type LineState =
  | { phase: "busy" }
  | { phase: "done"; version: number }
  | { phase: "error"; message: string };

const DEBOUNCE_MS = 200;

/** Everything that narrows the corpus, as the query string the two search endpoints read. */
function filterParams(filters: LineFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.filter && filters.filter !== "any") params.set("filter", filters.filter);
  if (filters.state) params.set("state", filters.state);
  if (filters.race) params.set("race", filters.race);
  if (filters.gender) params.set("gender", filters.gender);
  if (filters.flavor) params.set("flavor", filters.flavor);
  if (filters.voice) params.set("voice", filters.voice);
  if (filters.source?.length) params.set("source", filters.source.join(","));
  if (filters.npcType) params.set("type", filters.npcType);
  if (filters.zone !== undefined) params.set("zone", String(filters.zone));
  if (filters.client && filters.client !== DEFAULT_CLIENT_FILTER) params.set("client", filters.client);
  if (filters.narration) params.set("narration", "1");
  if (filters.noNarrator) params.set("nonarrator", "1");
  if (filters.voiceReady) params.set("ready", "1");
  if (filters.line) params.set("line", filters.line);
  if (filters.everyVoice) params.set("voices", "1");
  if (filters.overridden) params.set("overridden", "1");
  if (filters.ignored) params.set("ignored", "1");
  if (filters.dirty) params.set("dirty", "1");
  if (filters.reports) params.set("fb", filters.reports);
  if (filters.generatedBefore) params.set("before", filters.generatedBefore);
  if (filters.generatedAfter) params.set("after", filters.generatedAfter);
  if (filters.model) params.set("model", filters.model);
  if (filters.author) params.set("author", filters.author);
  if (filters.recorded) params.set("rec", filters.recorded);
  if (filters.minLevel !== undefined) params.set("minLevel", String(filters.minLevel));
  if (filters.maxLevel !== undefined) params.set("maxLevel", String(filters.maxLevel));
  if (filters.broadcast) params.set("bt", filters.broadcast);
  if (filters.playerGender) params.set("playerGender", filters.playerGender);
  return params;
}


/**
 * The URL change that narrows to one NPC.
 *
 * The entity type goes with the id because the two id spaces overlap - creature 68 is a
 * Stormwind City Guard, gameobject 68 is a Wanted Poster - so the id alone would pull in a
 * stranger.
 */
/** A voice pinned to fish.audio is spoken there whatever this collaborator chose. */
function pinOf(status: GenerationStatusResponse | null, voice: string) {
  return status?.pinned?.voices.includes(voice) ? status.pinned : null;
}

function speaksS3(status: GenerationStatusResponse | null, voice: string): boolean {
  const pin = pinOf(status, voice);
  if (pin) return isS3FishModel(pin.rate.modelId);
  return status?.provider === "fish" && isS3FishModel(status.rate.modelId);
}

/** The line a voice's row (`{lineId}~{voice}`) is of. naming.ts has this, but imports node:crypto. */
function lineOfVoice(lineId: string): string {
  return lineId.split("~")[0];
}

/** The moment a row's line is a side of (`:m`/`:f`), as naming.ts's momentOf gives it. */
function momentOfRow(lineId: string): string {
  return lineOfVoice(lineId).replace(/:[mf]$/, "");
}

function npcNarrowing(line: ResultLine) {
  return { q: String(line.npcId), filter: "npc", type: line.npcType };
}

function questNarrowing(line: ResultLine) {
  return { q: String(line.questId), filter: "quest", type: undefined };
}

/**
 * `ai`: whether the team worked in may use AI tools; a voice actor team regenerates nothing and
 * sets no speakers.
 */
export default function Explorer({ facets, ai }: { facets: Facets; ai: boolean }) {
  const router = useRouter();
  const t = useUiText().catalogue;
  const words = t.dialogs.deleteLine;
  const lang = useLang();
  const place = usePlace();
  const params = useSearchParams();
  const pathname = usePathname();
  const { data: session } = useSession();

  // Read once here and drilled down, rather than a hook per row: a page renders fifty
  // LineRows and the answer is the same for all of them.
  const may = useCan();
  const showRegenerate = ai && may("regenerate");
  // A voice actor team has no regenerate; its members override text under record.
  const canOverride = may(ai ? "regenerate" : "record");
  const canEditText = may("text");
  const canTriage = triages(may);
  // Ignoring hides a line from everyone and takes it out of the module, which is the reach
  // the generation settings have rather than the reach a rewrite has. Same gate as the API.
  const canConfigure = canConfigureGeneration(session?.user.role);
  const canIgnore = may("ignore");
  // Who speaks a line holds in every language, as an NPC's answer does: admins only, as the API.
  const canSpeakers = ai && isAdmin(session?.user.role);

  // The URL is the source of truth for a search, so a result is linkable and survives a
  // reload; `query` is the uncommitted keystroke state in front of it.
  const urlQuery = params.get("q") ?? "";
  const page = Math.max(1, Number(params.get("page")) || 1);

  // Everything but the free-text query, which the input runs ahead of. Rebuilt from the URL
  // rather than held in state, so the back button is a working undo for a filter too.
  const filters = useMemo<LineFilters>(
    () => ({
      q: urlQuery,
      filter: (params.get("filter") as Filter) ?? "any",
      state: audioStateFromParams(params),
      race: params.get("race") ?? undefined,
      gender: params.get("gender") ?? undefined,
      flavor: params.get("flavor") ?? undefined,
      voice: params.get("voice") ?? undefined,
      source: sourcesFromParam(params.get("source")),
      npcType: (params.get("type") as LineFilters["npcType"]) ?? undefined,
      // Only a zone on offer, as the server reads it: an unknown one would show as a filter in force.
      zone: facets.zones.find((zone) => String(zone.uiMapID) === params.get("zone"))?.uiMapID,
      client: clientFilterOf(params.get("client")),
      narration: params.get("narration") === "1",
      noNarrator: params.get("nonarrator") === "1",
      // The server drops it for anybody else, and a pill must not claim otherwise.
      voiceReady: showRegenerate && params.get("ready") === "1",
      line: params.get("line") ?? undefined,
      everyVoice: params.get("voices") === "1",
      overridden: params.get("overridden") === "1",
      ignored: params.get("ignored") === "1",
      dirty: params.get("dirty") === "1",
      reports: params.get("fb") === "open" ? "open" : undefined,
      generatedBefore: params.get("before") ?? undefined,
      generatedAfter: params.get("after") ?? undefined,
      model: params.get("model") ?? undefined,
      author: params.get("author") ?? undefined,
      recorded: RECORDED.find((value) => value === params.get("rec")),
      broadcast: BROADCAST_STATUSES.find((value) => value === params.get("bt")),
      minLevel: levelFromParam(params.get("minLevel")),
      maxLevel: levelFromParam(params.get("maxLevel")),
      playerGender: (["m", "f"] as const).find((value) => value === params.get("playerGender")),
    }),
    [params, urlQuery, facets.zones, showRegenerate],
  );

  const [query, setQuery] = useState(urlQuery);
  const [result, setResult] = useState<SearchResult | null>(null);
  // True from the start: the first search runs in an effect, after the first paint, and
  // until it answers the table has nothing to show but this.
  const [loading, setLoading] = useState(true);
  /** The voice-ready filter could not be answered: said, or the page would only go blank. */
  const [voicesUnread, setVoicesUnread] = useState(false);
  const [current, setCurrent] = useState<ResultLine | null>(null);

  // Which voices exist and what is left of the character budget. Read once, and only for
  // someone who could act on it.
  const [status, setStatus] = useState<GenerationStatusResponse | null>(null);
  // Per-line regeneration state, and per-file version numbers used to bust the audio cache.
  const [lineStates, setLineStates] = useState<Record<string, LineState>>({});
  const [versions, setVersions] = useState<Record<string, number>>({});
  // Bumped to fetch the page again after a recording upload, which can touch any row.
  const [refreshKey, setRefreshKey] = useState(0);
  const refetch = useCallback(() => setRefreshKey((key) => key + 1), []);
  const resultRef = useRef(result);
  resultRef.current = result;
  // What has been cleared since this page was fetched, laid over the rows' own marks until
  // the next fetch brings the acknowledgement back from the server.
  const { cleared, clear: clearDirty } = useClearDirty("quests");
  // The line whose spoken text is being rewritten, or null.
  const [overriding, setOverriding] = useState<ResultLine | null>(null);
  // The line whose original is being rewritten, or null.
  const [editing, setEditing] = useState<ResultLine | null>(null);
  // Another language's names, which are written as versions.
  // `touches` picks the rows on this page that show what is being translated.
  const [translating, setTranslating] = useState<{
    subject: TranslateSubject;
    touches: (row: ResultLine) => boolean;
  } | null>(null);
  const rename = useCallback((line: ResultLine, what: "npc" | "quest") => {
    setTranslating({
      touches:
        what === "npc"
          ? (row) => row.npcType === line.npcType && row.npcId === line.npcId
          : (row) => row.questId === line.questId,
      subject: what === "npc"
        ? {
            kind: line.npcType,
            entityId: String(line.npcId),
            title: line.npcName,
            subtitle: `${line.npcType} ${line.npcId}`,
            english: line.english?.npcName ?? "",
            current: line.missing?.npcName ? null : line.npcName,
          }
        : {
            kind: "quest",
            entityId: String(line.questId),
            title: line.questTitle ?? `quest ${line.questId}`,
            subtitle: `quest ${line.questId}`,
            english: line.english?.questTitle ?? "",
            current: line.missing?.questTitle ? null : line.questTitle,
          },
    });
  }, []);
  const [ignoring, setIgnoring] = useState<ResultLine | null>(null);
  const [speakerDialog, setSpeakerDialog] = useState<{ line: ResultLine; replace: boolean } | null>(null);
  // Anyone can open this one, signed in or not - see ReportDialog.
  const [reporting, setReporting] = useState<ResultLine | null>(null);
  const [pendingBatch, setPendingBatch] = useState<
    | (PendingBatch & {
        /**
         * The filters the estimate was quoted for, carried rather than re-read at confirm
         * time. The dialog can sit open while someone keeps typing, and enqueuing whatever
         * the search box says at the moment of the click would spend money on a set nobody
         * was shown.
         */
        filters: string;
      })
    | null
  >(null);
  // The queue, as the server sees it. Null until the first poll answers.
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  // What the enqueue request itself answered, as opposed to what the queue is doing: a
  // `null` result or a nonzero `skipped` count is information about the click, not about the
  // batch, and the snapshot the poll returns has no room for it.
  const [queueNote, setQueueNote] = useState<string | null>(null);
  // The high-water mark of jobs already adopted, so a poll only carries what is new and a
  // tab that slept catches up in one request instead of missing the window.
  const cursor = useRef<string | null>(null);

  const searchInput = useRef<HTMLInputElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const { sounding, events } = useSounding();

  // Query values written to the URL and not yet echoed back. See lib/url-echo: the input
  // runs ahead of the URL, so an echo that arrives mid-word must not be adopted.
  const pending = useRef<Pending>([]);

  useEffect(() => {
    const step = receive(pending.current, urlQuery);
    pending.current = step.pending;
    if (step.adopt) setQuery(urlQuery);
  }, [urlQuery]);

  /**
   * Write to the URL.
   *
   * Anything that changes what matches sends the reader back to page one, because page 9 of
   * a different result set is not where they were - and often does not exist. Only the pager
   * itself passes `page`.
   */
  const hrefFor = useCallback(
    (next: { page?: number } & Record<string, string | number | undefined>) => {
      const search = new URLSearchParams(params.toString());

      for (const [key, value] of Object.entries(next)) {
        if (key === "page") continue;
        if (value === undefined || value === "") search.delete(key);
        else search.set(key, String(value));
      }

      if (next.page !== undefined && next.page > 1) search.set("page", String(next.page));
      else search.delete("page");

      // The current path, never a literal "/": this explorer was the site root until the
      // merge moved it to /quests, and a hardcoded "/" sent every narrowing click to the
      // landing page carrying the filters it was asked for.
      return search.toString() ? `${pathname}?${search}` : pathname;
    },
    [params, pathname],
  );

  const historyMode = useHistoryMode();

  /** `typed` for the search box's own writes; see useHistoryMode. */
  const updateUrl = useCallback(
    (next: { page?: number } & Record<string, string | number | undefined>, typed = false) =>
      router[historyMode(typed)](hrefFor(next), { scroll: false }),
    [historyMode, hrefFor, router],
  );

  const updateFilters = useCallback(
    (next: Partial<LineFilters>) => {
      updateUrl({
        ...("filter" in next ? { filter: next.filter === "any" ? undefined : next.filter } : {}),
        // The two keys quests used before `state` are dropped whenever it is written, or an
        // old link's ?missing=1 would outlive the choice that replaced it.
        ...("state" in next ? { state: next.state, missing: undefined, outdated: undefined } : {}),
        ...("race" in next ? { race: next.race } : {}),
        ...("gender" in next ? { gender: next.gender } : {}),
        ...("flavor" in next ? { flavor: next.flavor } : {}),
        ...("voice" in next ? { voice: next.voice } : {}),
        ...("source" in next ? { source: next.source?.join(",") } : {}),
        ...("npcType" in next ? { type: next.npcType } : {}),
        ...("zone" in next ? { zone: next.zone === undefined ? undefined : String(next.zone) } : {}),
        ...("narration" in next ? { narration: next.narration ? "1" : undefined } : {}),
        ...("noNarrator" in next ? { nonarrator: next.noNarrator ? "1" : undefined } : {}),
        ...("voiceReady" in next ? { ready: next.voiceReady ? "1" : undefined } : {}),
        ...("client" in next ? { client: next.client === DEFAULT_CLIENT_FILTER ? undefined : next.client } : {}),
        ...("line" in next ? { line: next.line, voices: next.everyVoice ? "1" : undefined } : {}),
        ...("overridden" in next ? { overridden: next.overridden ? "1" : undefined } : {}),
        ...("dirty" in next ? { dirty: next.dirty ? "1" : undefined } : {}),
        ...("reports" in next ? { fb: next.reports } : {}),
        ...("ignored" in next ? { ignored: next.ignored ? "1" : undefined } : {}),
        ...("generatedBefore" in next ? { before: next.generatedBefore } : {}),
        ...("generatedAfter" in next ? { after: next.generatedAfter } : {}),
        ...("model" in next ? { model: next.model } : {}),
        ...("author" in next ? { author: next.author } : {}),
        ...("recorded" in next ? { rec: next.recorded } : {}),
        ...("broadcast" in next ? { bt: next.broadcast } : {}),
        ...("minLevel" in next ? { minLevel: next.minLevel } : {}),
        ...("maxLevel" in next ? { maxLevel: next.maxLevel } : {}),
        ...("playerGender" in next ? { playerGender: next.playerGender } : {}),
      });
    },
    [updateUrl],
  );

  /**
   * Drop every filter, the query with them.
   *
   * Navigates to the bare path rather than deleting keys one by one: every parameter this
   * page reads either narrows the corpus or is the page number, and page 9 of the unfiltered
   * corpus is not where anyone wants to land. A key added later is then cleared by default,
   * which is the safer way for this to be wrong.
   *
   * The query is reset through `pending` as well, so the echo machinery does not treat the
   * cleared input as a stale value and put the old query back. See lib/url-echo.
   */
  const clearAll = useCallback(() => {
    setQuery("");
    pending.current = write(pending.current, "");
    router[historyMode(false)](pathname, { scroll: false });
  }, [historyMode, pathname, router]);

  // Held in a ref so the debounce below restarts on keystrokes only. `updateUrl` changes
  // identity on every param change, and letting that reset the timer would let a filter
  // toggle mid-word push the search out by another interval.
  const updateUrlRef = useRef(updateUrl);
  useEffect(() => {
    updateUrlRef.current = updateUrl;
  }, [updateUrl]);

  useEffect(() => {
    if (query === target(pending.current, urlQuery)) return;
    const timer = setTimeout(() => {
      pending.current = write(pending.current, query);
      updateUrlRef.current({ q: query }, true);
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query, urlQuery]);

  // A stable string, so the search effect below re-runs when the filters change rather than
  // on every render that rebuilds the object.
  const filterQuery = useMemo(() => filterParams(filters).toString(), [filters]);

  useEffect(() => {
    const controller = new AbortController();
    const search = new URLSearchParams(filterQuery);
    if (page > 1) search.set("page", String(page));

    setLoading(true);
    fetch(withLang(place, `/api/quests/search?${search}`), { signal: controller.signal })
      .then(async (r) => {
        // An error body is no result: a team renamed since the page loaded answers 404.
        const body = await r.json().catch(() => null);
        setResult(r.ok ? (body as SearchResult) : null);
        setVoicesUnread(!r.ok && body?.code === "voices_unread");
        setLoading(false);
      })
      .catch((error) => {
        if (error.name !== "AbortError") setLoading(false);
      });

    return () => controller.abort();
  }, [filterQuery, page, refreshKey, place]);

  useEffect(() => {
    if (!showRegenerate) return;
    const controller = new AbortController();
    void fetchGenerationStatus(place, controller.signal).then(setStatus);
    return () => controller.abort();
  }, [showRegenerate, place]);

  /**
   * Adopt a rewritten line.
   *
   * Patched into the result in place rather than refetched: the search that produced this page
   * is unchanged, and a refetch would rebuild fifty rows to move one string. Every row sharing
   * the file is patched, because an override is keyed on the file and they all now say it.
   *
   * The file becomes stale here rather than waiting for the next fetch, because the claim is
   * already true: whatever audio exists was made from the old text.
   */
  const handleOverrideSaved = useCallback((file: string, text: string | null) => {
    setOverriding(null);
    setResult((current) =>
      current
        ? {
            ...current,
            lines: current.lines.map((line) =>
              line.audioPath === file
                ? {
                    ...line,
                    override: text,
                    voiceable: isVoiceable(line, text ?? line.text),
                    stale: line.hasAudio,
                  }
                : line,
            ),
          }
        : current,
    );
  }, []);

  /**
   * Fetch the rows `touches` picks again and swap them in where they sit. See lib/row-refresh.
   *
   * The id alone, not the page's filters, so a row the change moved out of the filter stays.
   * `ignored` because the search hides those rows unless asked.
   */
  const refreshRows = useCallback(
    async (touches: (row: ResultLine) => boolean) => {
      const rows = resultRef.current?.lines.filter(touches) ?? [];
      if (!rows.length) return;
      const ignored = new Set(rows.filter((row) => row.ignored).map((row) => row.lineId));
      const fresh = await fetchRows<ResultLine>(
        (id) => {
          const search = new URLSearchParams({ line: id });
          if (ignored.has(id)) search.set("ignored", "1");
          return withLang(place, `/api/quests/search?${search}`);
        },
        rows.map((row) => row.lineId),
      );
      setResult((current) =>
        current && { ...current, lines: patchRows(current.lines, fresh, (row) => row.lineId, (row) => row.key) },
      );
    },
    [place],
  );

  const { removing, remove } = useRemovals(refetch);

  // Every voice's row of the line (`{lineId}~{voice}`) is fetched again: one another language
  // still has comes back waiting for text, one with nothing left goes.
  const deleteLine = useDeleteLine(
    remove,
    (target) => refreshRows((row) => lineOfVoice(row.lineId) === lineOfVoice(target.lineId)),
    (target) => lineOfVoice(target.lineId),
  );

  /**
   * Take a speaker off a line. Every row of the moment and of the file is fetched again: the
   * speaker leaves both player-gender sides, and the file may pass to another speaker's voice.
   */
  const removeSpeaker = useCallback(
    (line: ResultLine) => {
      return remove({
        key: line.key,
        url: `/api/quests/lines/speakers?${new URLSearchParams({ lineId: line.lineId, npcType: line.npcType, npcId: String(line.npcId) })}`,
        subject: line.npcName,
        done: { title: fill(words.speakerDeleted, { name: line.npcName }), detail: lineOfVoice(line.lineId) },
        failed: t.speakerFailed,
        refresh: () =>
          refreshRows((row) => momentOfRow(row.lineId) === momentOfRow(line.lineId) || row.audioPath === line.audioPath),
      });
    },
    [refreshRows, remove, t, words],
  );

  /**
   * Adopt an ignore decision without a reload.
   *
   * The row stays where it is rather than vanishing: a search is a snapshot, and having the
   * line disappear from under the person who just ignored it hides the chip that says what
   * they did. It is gone on the next search, which is when the filter is asked again.
   */
  const handleIgnoreSaved = useCallback((lineId: string, reason: string | null) => {
    setIgnoring(null);
    setResult((current) =>
      current
        ? {
            ...current,
            lines: current.lines.map((line) =>
              line.lineId === lineId ? { ...line, ignored: reason } : line,
            ),
          }
        : current,
    );
  }, []);

  /**
   * Adopt a restored take.
   *
   * The same bookkeeping a fresh generation does - the version bumps the audio URL so the
   * browser stops replaying what was there a moment ago - except the line is not marked
   * "regenerated", because it was not.
   */
  const handleRestored = useCallback(
    (file: string, version: number) => {
      setVersions((current) => ({ ...current, [file]: version }));
      void refreshRows((row) => row.audioPath === file);
    },
    [refreshRows],
  );

  /**
   * Why this line's Regenerate control is unavailable, or null.
   *
   * Only three of the twenty voices exist today, so this is the usual state rather than an
   * edge case. Nothing is blocked while the status is still loading: guessing wrong towards
   * "disabled" would hide a control that works.
   */
  const blockedReason = useCallback(
    (line: ResultLine): string | null => {
      // `voiceable`, not the corpus's `generatable`: that flag was baked in before a stage
      // direction could be narrated or an override could strip a token, so it says no to 55
      // lines the server will happily generate. Reading it here disabled the button on
      // exactly the lines this feature exists for.
      // Before voiceability: an ignored line is a decision rather than a defect, and saying
      // "never voiced: invalid-chars" about one would name the wrong reason.
      if (line.ignored) {
        return `Ignored: ${line.ignored}`;
      }
      if (!line.voiceable) {
        // Named from the voice: a translation's row carries its own skipReason, which knows
        // nothing of the model slot that is why it is refused (text-gate.ts).
        if (isModelVoice(line.voice)) return `No voice chosen for ${line.voice} yet`;
        return `Never voiced: ${line.skipReason}`;
      }
      // Before the voice checks: with no key the roster is empty, so every line would
      // otherwise be blocked for the wrong reason - "no voice named orc-male-shady" when
      // the truth is that nothing has been asked.
      if (!status) return null;
      // fish.audio's key and references decide for a pinned voice, exactly as the server will.
      const pinned = pinOf(status, line.voice);
      const target = pinned ? "fish" : status.provider;
      // Named for the generator this line goes to, not always ElevenLabs: someone on
      // fish.audio with a key and references was otherwise told to go and set up a provider
      // they do not use.
      const provider = PROVIDER_NAME[target];
      const voices = pinned ? pinned.references : status.voices;
      const missing = (voice: string) =>
        target === "fish"
          ? `No fish.audio reference for "${voice}" in this language yet — cut one on /voices`
          : target === "voicestudio"
            ? `No VoiceStudio profile for "${voice}" in this language — create it in VoiceStudio`
            : `No ElevenLabs voice named "${voice}" yet — create it on /voices`;
      if (pinned ? pinned.noApiKey : status.noApiKey) {
        return `${pinned ? `${line.voice} is pinned to fish.audio: n` : "N"}o ${provider} ${target === "voicestudio" ? "connection" : "key"} on your account — set one in your profile`;
      }
      const layout = layoutOf(target, (pinned ?? status).rate.modelId);
      // The line's own voice is needed only if it reads part of the line.
      const absent = absentVoice(line.override ?? line.text, line.voice, layout, (slot) => voices.includes(slot));
      if (!absent) return null;
      if (absent === line.voice) return missing(absent);
      return `${absent === NARRATOR_VOICE ? "Narrated line" : "Marked line"}: ${missing(absent)}`;
    },
    [status],
  );

  /**
   * Record a finished take.
   *
   * Every line resolving to this file now has audio, not just the one clicked: a gossip
   * file is shared by every NPC of that race and gender who says the same thing.
   */
  const applySuccess = useCallback(
    (file: string, version: number, lineId: string) => {
      // The version busts the audio cache at once; everything else the row shows -- that it
      // has audio, how many takes, whether it is stale -- comes back with the rows.
      setVersions((current) => ({ ...current, [file]: version }));
      setLineStates((current) => ({ ...current, [lineId]: { phase: "done", version } }));
      void refreshRows((row) => row.audioPath === file || row.lineId === lineId);
    },
    [refreshRows],
  );

  /**
   * Watch the queue.
   *
   * Polling rather than a stream: pm2 runs two workers and only one of them is draining, so
   * a socket held by the other would have to read Postgres anyway - and a poll survives a
   * sleeping tab, a dropped connection and nginx without any of them being special cases.
   *
   * Two seconds while there is work and fifteen while there is not, so an idle page is not
   * asking a database forty times a minute for the same empty answer.
   */
  useEffect(() => {
    if (!showRegenerate) return;

    let timer: NodeJS.Timeout;
    let cancelled = false;
    // The last snapshot's activity, kept outside state so a dropped poll has something to
    // fall back on: a null response means the network hiccuped, not that the batch finished,
    // and scheduling the next attempt at the idle pace would leave the panel stale for up to
    // fifteen seconds of a batch someone is actively watching.
    let active = false;
    const controller = new AbortController();

    async function poll() {
      const snapshot = await fetchQueue(place, cursor.current, controller.signal);
      if (cancelled) return;

      if (snapshot) {
        active = snapshot.active;
        cursor.current = snapshot.cursor;
        setQueue(snapshot);
        // Every line that landed since the last poll, adopted the same way a click's result
        // is - which is what makes another admin's work show up on this page.
        // Only this section's, in this page's language: the queue carries all of them.
        for (const job of snapshot.finished) {
          if (job.source !== "quests" || job.lang !== lang) continue;
          applySuccess(job.file, job.version, job.lineId);
        }
      }

      timer = setTimeout(poll, active ? 2_000 : 15_000);
    }

    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [showRegenerate, applySuccess, lang]);

  /**
   * Regenerate one line.
   *
   * On success the line is marked as having audio and its file's version is recorded. That
   * version becomes a query parameter on the audio URL: the path does not change when a file
   * is replaced, and /api/quests/audio answers with a weak ETag, so without it the browser would
   * happily replay the take that was just overwritten.
   */
  const regenerateLine = useCallback(async (line: ResultLine) => {
    setLineStates((current) => ({ ...current, [line.lineId]: { phase: "busy" } }));

    const response = await regenerate(place, line.lineId);

    if (!response.ok) {
      setLineStates((current) => ({
        ...current,
        [line.lineId]: { phase: "error", message: response.message },
      }));
      return;
    }

    applySuccess(response.file, response.version, line.lineId);
  }, [applySuccess, place]);

  /**
   * Clear every dirty file the current search matches, not just this page's.
   *
   * The search route answers `ids=1` with the dirty files of the whole match set, the same
   * question the places explorer asks its own route -- so nothing is cleared that the server
   * would not have called dirty.
   */
  const clearAllDirty = useCallback(async () => {
    const params = new URLSearchParams(filterQuery);
    params.set("ids", "1");
    const response = await fetch(withLang(place, `/api/quests/search?${params}`)).catch(() => null);
    if (!response?.ok) return;
    const { dirtyFiles } = (await response.json()) as { dirtyFiles?: string[] };
    clearDirty(dirtyFiles ?? []);
  }, [filterQuery, clearDirty, place]);

  /**
   * Ask to regenerate everything the current search matches.
   *
   * The whole match set, not the page on screen - which is why the jobs are fetched rather
   * than taken from `result`. It always stops for confirmation: this is the only guard
   * between one click and a large share of a month's budget, and the set behind it can be
   * the entire corpus.
   */
  const requestBatch = useCallback(async () => {
    const quoted = filterQuery;
    // Open on the click: on the whole corpus the set takes seconds to come back.
    setPendingBatch({ label: "every line this search matches", filters: quoted, estimate: null });
    const batch = await fetchBatchJobs(place, new URLSearchParams(quoted));

    // Only into the dialog this request opened, which may have been cancelled, or replaced
    // by a later click, while the set was on its way.
    setPendingBatch((open) => {
      if (open?.filters !== quoted || open.estimate) return open;
      if (!batch) return { ...open, failed: true };
      // The same arithmetic the server would do, from the rate it reported. Falls back to
      // the list rate, which overstates - the right direction for a number meant to give
      // someone pause.
      const rate = status?.rate ?? { rate: LIST_RATE, samples: 0, modelId: null };
      // Pinned voices' lines are priced apart, in fish.audio's dollars: credits and dollars
      // are never added together.
      const pinned = status?.pinned ?? null;
      const isPinned = (job: (typeof batch.jobs)[number]) => pinOf(status, job.voice) !== null;
      const priced = (jobs: typeof batch.jobs) =>
        jobs.map((job) => ({ file: job.audioPath, characters: job.characters }));
      const fishJobs = batch.jobs.filter(isPinned);
      return {
        ...open,
        matched: batch.matched,
        skipped: batch.skipped,
        estimate: estimateBatch(priced(batch.jobs.filter((job) => !isPinned(job))), rate),
        pinnedEstimate:
          pinned && fishJobs.length > 0 ? estimateBatch(priced(fishJobs), pinned.rate) : null,
      };
    });
  }, [filterQuery, status, place]);

  /**
   * Hand the confirmed batch to the server.
   *
   * The filters go, not the job list: the server re-derives the set with the same query the
   * estimate was built from, so what is queued is what was quoted, and a forty-thousand-line
   * batch is a small request. They come from `pendingBatch` rather than from the live search,
   * which may have moved on while the dialog was open.
   */
  const startBatch = useCallback(async () => {
    if (!pendingBatch?.estimate) return;
    setPendingBatch(null);
    setQueueNote(null);

    const result = await queueBatch(
      { source: "quests", filters: new URLSearchParams(pendingBatch.filters) },
      pendingBatch.label,
      place,
    );
    if (!result) {
      // No reason offered because none was given: the route refused for a cause this
      // response does not carry, and inventing one would be a guess dressed as an answer.
      setQueueNote(t.queueFailed);
    } else if ("error" in result) {
      setQueueNote(result.error);
    } else if (result.skipped > 0) {
      setQueueNote(`${result.skipped.toLocaleString()} already queued`);
    }

    // Do not wait for the two-second tick to show that the button did something. This races
    // the poll effect's own fetch harmlessly: applySuccess is idempotent and the cursor only
    // advances, so whichever answer lands first, adopting it twice or out of order changes
    // nothing.
    const snapshot = await fetchQueue(place, cursor.current);
    if (snapshot) {
      cursor.current = snapshot.cursor;
      setQueue(snapshot);
    }
  }, [pendingBatch, place]);

  const play = useCallback((line: ResultLine) => {
    setCurrent(line);
    // The src changes with `current`, so play after React has committed it.
    queueMicrotask(() => void audio.current?.play().catch(() => {}));
  }, []);

  /** A row's button. Not `play` itself, which j and k also call, and must never pause. */
  const toggle = (line: ResultLine) => {
    if (sounding && line.key === current?.key) audio.current?.pause();
    else play(line);
  };

  const narrowTo = useCallback(
    (next: { q: string } & Record<string, string | undefined>) => {
      setQuery(next.q);
      pending.current = write(pending.current, next.q);
      updateUrl(next);
    },
    [updateUrl],
  );

  const narrowToNpc = useCallback((line: ResultLine) => narrowTo(npcNarrowing(line)), [narrowTo]);
  const narrowToQuest = useCallback((line: ResultLine) => narrowTo(questNarrowing(line)), [narrowTo]);
  const npcHref = useCallback((line: ResultLine) => hrefFor(npcNarrowing(line)), [hrefFor]);
  const questHref = useCallback((line: ResultLine) => hrefFor(questNarrowing(line)), [hrefFor]);

  // A flat, in-display-order list of what can actually be played, for j/k. This page only:
  // paging is a deliberate act, not something arrow keys should do behind your back.
  const playable = useMemo(
    () => (result?.lines ?? []).filter((line) => line.hasAudio),
    [result],
  );

  const step = useCallback(
    (delta: number) => {
      if (!playable.length) return;
      const at = current ? playable.findIndex((l) => l.key === current.key) : -1;
      const next = playable[Math.min(Math.max(at + delta, 0), playable.length - 1)];
      if (next) play(next);
    },
    [playable, current, play],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const typing = isTypingTarget(event.target);

      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchInput.current?.focus();
        searchInput.current?.select();
        return;
      }
      if (typing) return;

      if (event.key === " ") {
        // Space stays a global play/pause even when a row control has focus. The
        // preventDefault is what keeps it from also activating that control, so buttons
        // inside a result row are reached with Enter.
        event.preventDefault();
        const el = audio.current;
        if (el?.src) void (el.paused ? el.play().catch(() => {}) : el.pause());
      } else if (event.key === "j") {
        step(1);
      } else if (event.key === "k") {
        step(-1);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [step]);

  useEffect(() => {
    if (!current) return;
    document
      .querySelector(`[data-line-key="${CSS.escape(current.key)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const pageCount = result ? Math.max(1, Math.ceil(result.total / result.limit)) : 1;
  // This page's marks, minus what has been cleared without a refetch since.
  const marked = new Set(
    (result?.lines ?? [])
      .filter((line) => line.dirty && !cleared.has(line.audioPath))
      .map((line) => line.audioPath),
  ).size;

  // The search sends facets only to somebody working in the language; see MadeBy.tsx.
  // A voice actor team's lines have recordings, not takes, so no take state and no voice.
  const showTakes = ai;
  const showMadeBy = ai && result?.madeBy !== undefined;
  const showRecordings = result?.recordable === true;

  return (
    <>
      <div className="bs-wide">

        <SearchBar
          ref={searchInput}
          query={query}
          filters={filters}
          facets={facets}
          onQuery={setQuery}
          onFilters={updateFilters}
          onClearAll={clearAll}
          canTriage={canTriage}
          canVoice={showRegenerate}
          madeBy={result?.madeBy}
          recordable={showRecordings}
          counts={result?.counts}
        />

        {showRecordings && <RecordingDropZone source="quests" onUploaded={refetch} />}

        {/* No dropdown to sit in: a line id arrives by link from /reports, so without this
            the list would be narrowed with nothing on the page saying so. */}
        {filters.line && (
          <div className="text-muted-foreground mt-3 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs">
            <span>
              {t.showingOne} <span className="font-mono">{filters.line}</span>
            </span>
            <Button size="xs" variant="ghost" onClick={() => updateFilters({ line: undefined })}>
              {t.showEverything}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 pb-1">
          {loading && result && <Refreshing />}
          {/* This page's marks, which is what the row-level question was asked for. The
              corpus-wide count is what the "pronunciation moved" filter is for. */}
          {showRegenerate && marked > 0 && (
            <span className="flex items-center gap-1 text-sm text-amber-300">
              {fill(t.markedHere, { n: marked })}
              <Button size="xs" variant="ghost" onClick={() => void clearAllDirty()}>
                {t.clearAllMatching}
              </Button>
            </span>
          )}
          {showRegenerate && result && result.total > 0 && (
            <BatchGenerate total={result.total} state={filters.state} noun="line" onClick={() => void requestBatch()} />
          )}
        </div>

        <Pagination
          page={page}
          pageCount={pageCount}
          onPage={(next) => updateUrl({ page: next })}
        />
      </div>

      <div className="bs-wide">
        {loading && !result && <Loading />}
        {voicesUnread && !loading && <p role="alert" className="cat-empty">{t.voicesUnread}</p>}

        {result && result.lines.length > 0 && (
          <div className="cat-list">
            {/* Fixed layout, so the columns line up down the page: left to auto sizing, one long
                quest title would widen its column for every row. */}
            <table
              aria-busy={loading}
              className={`cat-table w-full table-fixed border-collapse text-sm transition-opacity ${loading ? "opacity-60" : ""}`}
            >
              <colgroup>
                <col className="w-12" />
                <col />
                <col className="w-56" />
                {showTakes && <col className="w-36" />}
                {showMadeBy && <col className="w-36" />}
                {showRecordings && <col className="w-28" />}
                <col className="w-48" />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">{t.columns.play}</span>
                  </th>
                  <th>{t.columns.line}</th>
                  <th>{t.columns.quest}</th>
                  {showTakes && <th>{t.columns.audio}</th>}
                  {showMadeBy && <th>{t.columns.madeBy}</th>}
                  {showRecordings && <th>{t.columns.voiceActor}</th>}
                  <th>
                    <span className="sr-only">{t.columns.actions}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.lines.map((line, index) => (
                  <Fragment key={line.key}>
                    {newSpeaker(line, result.lines[index - 1]) && (
                      <SpeakerHeader
                        line={line}
                        columns={4 + (showTakes ? 1 : 0) + (showMadeBy ? 1 : 0) + (showRecordings ? 1 : 0)}
                        onRename={lang !== BASE_LANG && canEditText ? rename : null}
                        showDirection={ai}
                        showNpcPage={isAdmin(session?.user.role)}
                        onNarrowToNpc={narrowToNpc}
                        npcHref={npcHref}
                      />
                    )}
                    <LineRow
                      line={line}
                      current={line.key === current?.key}
                      playing={sounding && line.key === current?.key}
                      showTakes={showTakes}
                      showMadeBy={showMadeBy}
                      showRecordings={showRecordings}
                      onRecordingChanged={(l) => void refreshRows((row) => row.audioPath === l.audioPath)}
                      canRegenerate={showRegenerate}
                      canOverride={canOverride}
                      canTriage={canTriage}
                      onOverrideAnswered={(l) =>
                        void refreshRows((row) => row.driftedOverride?.file === l.driftedOverride?.file)
                      }
                      state={lineStates[line.lineId]}
                      blocked={blockedReason(line)}
                      takes={line.take?.takes ?? 0}
                      version={versions[line.audioPath] ?? line.take?.version ?? null}
                      stale={line.stale}
                      dirty={line.dirty && !cleared.has(line.audioPath)}
                      onClearDirty={(l) => clearDirty([l.audioPath])}
                      onPlay={toggle}
                      onEditText={lang !== BASE_LANG && canEditText ? setEditing : null}
                      onOverride={setOverriding}
                      onRename={lang !== BASE_LANG && canEditText ? rename : null}
                      onIgnore={canIgnore ? setIgnoring : null}
                      onAddSpeaker={canSpeakers ? (l) => setSpeakerDialog({ line: l, replace: false }) : null}
                      onReplaceSpeaker={canSpeakers ? (l) => setSpeakerDialog({ line: l, replace: true }) : null}
                      onRemoveSpeaker={canSpeakers ? (l) => void removeSpeaker(l) : null}
                      removing={removing.has(line.key) || removing.has(lineOfVoice(line.lineId))}
                      onDelete={
                        deleteLine.open &&
                        ((l) =>
                          deleteLine.open?.({
                            source: "quests",
                            lineId: l.lineId,
                            subject: l.npcName,
                            text: l.override ?? l.text,
                            ignored: Boolean(l.ignored),
                          }))
                      }
                      onReport={setReporting}
                      onRegenerate={regenerateLine}
                      onRestored={handleRestored}
                      onNarrowToQuest={narrowToQuest}
                      questHref={questHref}
                    />
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {result && result.lines.length === 0 && <p className="cat-empty">{t.empty}</p>}
      </div>

      <div className="bs-wide">
        <Pagination
          page={page}
          pageCount={pageCount}
          onPage={(next) => updateUrl({ page: next })}
        />

        <p className="text-muted-foreground mt-6 flex flex-wrap items-center gap-1.5 text-xs">
          <Key>/</Key> {t.shortcuts.search} · <Key>space</Key> {t.shortcuts.playPause} · <Key>j</Key> <Key>k</Key> {" "}
          {t.shortcuts.step}
        </p>
      </div>

      <OverrideDialog
        line={overriding}
        // A cue is S3's alone to perform; the S2 models leave it to the narrator.
        s3={overriding !== null && speaksS3(status, overriding.voice)}
        onSaved={handleOverrideSaved}
        onRewritten={() => {
          const file = overriding?.audioPath;
          setOverriding(null);
          void refreshRows((row) => row.audioPath === file);
        }}
        onCancel={() => setOverriding(null)}
      />

      {editing && (
        <QuestTextDialog
          key={editing.key}
          line={editing}
          onSaved={(written) => {
            setEditing(null);
            const shown = new Set(resultRef.current?.lines.map((row) => lineOfVoice(row.lineId)));
            // A split's lines are new ids, which no row on the page could be refreshed into.
            if (written.some((id) => !shown.has(id))) refetch();
            else void refreshRows((row) => written.includes(lineOfVoice(row.lineId)));
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      <TranslateDialog
        subject={translating?.subject ?? null}
        onClose={() => setTranslating(null)}
        // Fetched again rather than patched: a line's text changes whether it can be voiced.
        onSaved={() => {
          if (translating) void refreshRows(translating.touches);
        }}
      />

      {deleteLine.dialog}

      <IgnoreDialog
        line={ignoring}
        onSaved={handleIgnoreSaved}
        onCancel={() => setIgnoring(null)}
      />

      <AddSpeakerDialog
        line={speakerDialog?.line ?? null}
        replace={speakerDialog?.replace}
        // Fetched again: a speaker in another voice is a new row of its own.
        onSaved={() => {
          const line = speakerDialog?.line;
          setSpeakerDialog(null);
          if (line) void refreshRows((row) => row.lineId === line.lineId || row.audioPath === line.audioPath);
        }}
        onCancel={() => setSpeakerDialog(null)}
      />

      <ReportDialog
        subject={reporting && { source: "quests", line: reporting }}
        onClose={() => setReporting(null)}
      />

      <RegenerateDialog
        pending={pendingBatch}
        status={status}
        onConfirm={() => void startBatch()}
        onCancel={() => setPendingBatch(null)}
      />

      {/* Panel and player are stacked in one fixed container so the panel sits flush on top of
          the player, whatever height the player happens to be. */}
      <div className="fixed inset-x-0 bottom-0 z-40" {...events}>
        <RegenerationPanel
          queue={queue}
          note={queueNote}
          onStop={() => void stopQueue(place)}
          onDismiss={() => setQueueNote(null)}
        />

        <Player
          ref={audio}
          line={current}
          version={current ? (versions[current.audioPath] ?? current.take?.version) : undefined}
        />
      </div>
    </>
  );
}
