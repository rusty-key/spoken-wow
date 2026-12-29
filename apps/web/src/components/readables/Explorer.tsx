"use client";

import { useSounding } from "@/components/useSounding";
import { rewrittenState } from "@/lib/audio-state";
import { PAGE_SIZE } from "@/lib/page-size";
import { BatchGenerate } from "@/components/catalogue/RowParts";
import { TranslateDialog, type TranslateSubject } from "@/components/TranslateDialog";
import { useCan } from "@/components/useCan";
import { useDeleteLine } from "@/components/DeleteLineDialog";
import { fill } from "@/lib/site-text/format";
import { useHistoryMode } from "@/components/useHistoryMode";
import { useLang, usePlace } from "@/components/LangProvider";
import { BASE_LANG, withLang } from "@/lib/lang";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ApiKeyRequiredDialog from "@/components/ApiKeyRequiredDialog";
import Pagination from "@/components/Pagination";
import RegenerateDialog, { type PendingBatch } from "@/components/RegenerateDialog";
import RegenerationPanel from "@/components/RegenerationPanel";
import { BookList } from "@/components/readables/BookList";
import RecordingDropZone from "@/components/RecordingDropZone";
import ReportDialog from "@/components/ReportDialog";
import { PageTextDialog } from "@/components/readables/PageTextDialog";
import TextOverrideDialog from "@/components/TextOverrideDialog";
import type { RowState } from "@/components/readables/PageRow";
import { Player } from "@/components/readables/Player";
import { SearchBar } from "@/components/readables/SearchBar";
import { Wide } from "@/components/Width";
import { Loading, Refreshing } from "@/components/Loading";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import type { BookFacet } from "@/lib/readables/catalogue";
import {
  filterParams,
  filtersFromParams,
  ownerEntityKind,
  type PageFilters,
} from "@/lib/readables/filters";
import type { ResultLine, SearchResult } from "@/lib/readables/search";
import { totals as estimateTotals, LIST_RATE } from "@/lib/generation/billing";
import {
  fetchGenerationStatus,
  fetchQueue,
  queueBatch,
  stopQueue,
  type GenerationStatusResponse,
  type QueueSnapshot,
} from "@/lib/generation/client";
import { useClearDirty } from "@/lib/generation/use-clear-dirty";
import { noApiKeyMessage } from "@/lib/no-api-key";
import { fetchRows, patchRows } from "@/lib/row-refresh";
import { withTextOverride } from "@/lib/text-overrides/rows";
import * as echo from "@/lib/url-echo";
import { triages } from "@/lib/reports/reports";

// Long enough to hold a whole typed word: the timer restarts on every keystroke, so this is
// the pause after the last one rather than a rate limit. Enter fires the search immediately.
const DEBOUNCE_MS = 500;

type Batch = PendingBatch & {
  lineIds: string[];
  /** Set for one book read whole, which is one request and never the queue's. */
  bookId?: string;
};

/** `ai`: whether the team worked in may use AI tools; a voice actor team regenerates nothing. */
export function Explorer({ books, ai }: { books: BookFacet[]; ai: boolean }) {
  const t = useUiText();
  const lang = useLang();
  const place = usePlace();
  const pathname = usePathname();
  const params = useSearchParams();

  // What this visitor may do. Read in the browser for UserMenu's reason: a session read in
  // the layout would put a database round trip in front of every page view. Every one of
  // these is checked again server-side; nothing here is an access control.

  const may = useCan();
  const canRegenerate = ai && may("regenerate");
  // A voice actor team has no regenerate; its members override text under record.
  const canOverride = may(ai ? "regenerate" : "record");
  const canEdit = may("text");
  const canTriage = triages(may);
  // The book owner's name in this language, written as its own version in entity_name.
  const [naming, setNaming] = useState<TranslateSubject | null>(null);

  // FILTERS ARE REBUILT FROM THE URL EVERY RENDER rather than held in state, so the back
  // button is a working undo for a filter change and a link carries the exact view somebody
  // was looking at. Both other explorers make the same argument.
  const filters = useMemo<PageFilters>(() => filtersFromParams(params), [params]);
  const page = Math.max(1, Number(params.get("page")) || 1);

  const urlQuery = filters.q ?? "";
  const [query, setQuery] = useState(urlQuery);
  const pending = useRef<echo.Pending>([]);

  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState<ResultLine | null>(null);
  const [rowStates, setRowStates] = useState<Record<string, RowState>>({});
  // Anyone can open this one, signed in or not -- see ReportDialog.
  const [reportFor, setReportFor] = useState<ResultLine | null>(null);
  // The page whose text is being rewritten, and the rewrites made since the last search:
  // re-running it would reorder the table under the cursor, and with ?state=stale the page
  // just edited would vanish as it was saved.
  const [editFor, setEditFor] = useState<ResultLine | null>(null);
  const [rewritten, setRewritten] = useState<Record<string, string>>({});
  const [overriding, setOverriding] = useState<ResultLine | null>(null);
  // Bumped per page after a regeneration, to bust the browser's audio cache: the filename
  // does not change, so without this the take that was replaced keeps playing.
  const [versions, setVersions] = useState<Record<string, number>>({});
  /**
   * The batch waiting to be confirmed, with the ids it was quoted for.
   *
   * The ids are a snapshot rather than the live filter: the dialog can sit open while the
   * search box keeps being typed into, and spending on a set nobody was shown is the
   * failure to avoid.
   */
  const [pendingBatch, setPendingBatch] = useState<Batch | null>(null);
  // Which click the open dialog belongs to, so a set that lands after a cancel or a later
  // click is dropped rather than shown.
  const batchRequest = useRef(0);

  // The shared queue, which all three sections poll. A batch someone else started is
  // spending the same plan's credits, so it belongs on this screen too.
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [queueNote, setQueueNote] = useState<string | null>(null);
  const cursor = useRef<string | null>(null);
  const [status, setStatus] = useState<GenerationStatusResponse | null>(null);
  // A refusal for want of a key, which is not a failure of the page and does not belong in
  // its row: the row would say "failed" for something the corpus had no part in.
  const [keyRequired, setKeyRequired] = useState<string | null>(null);

  const audio = useRef<HTMLAudioElement | null>(null);
  const { sounding, events } = useSounding();
  const searchInput = useRef<HTMLInputElement | null>(null);

  //----------------------------------------------------------------------------
  // URL
  //----------------------------------------------------------------------------

  // The native history calls rather than the router: nothing on this screen needs the
  // server for a filter change -- the rows come from /api/readables/search -- and Next
  // re-renders useSearchParams() from a native history call, so the URL still carries the
  // view without a round trip per keystroke.
  const historyMode = useHistoryMode();

  /** `typed` for the search box's own writes; see useHistoryMode. */
  const writeQuery = useCallback(
    (search: URLSearchParams, typed = false) => {
      const next = search.toString();
      const url = next ? `${pathname}?${next}` : pathname;
      if (historyMode(typed) === "push") window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    },
    [historyMode, pathname],
  );

  const updateUrl = useCallback(
    (next: Record<string, string | number | undefined>, typed = false) => {
      const merged = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(next)) {
        if (value === undefined || value === "" || value === 0) merged.delete(key);
        else merged.set(key, String(value));
      }
      // Any change other than paging returns to page 1: staying on page 7 of a result set
      // that just became three pages long shows nothing and looks like a bug.
      if (!("page" in next)) merged.delete("page");
      writeQuery(merged, typed);
    },
    [params, writeQuery],
  );

  // Held in a ref so a filter change mid-word does not restart the keystroke timer.
  const updateUrlRef = useRef(updateUrl);
  updateUrlRef.current = updateUrl;

  const commitQuery = useCallback((value: string) => {
    pending.current = echo.write(pending.current, value);
    updateUrlRef.current({ q: value }, true);
  }, []);

  // A debounce, not a throttle: every keystroke clears and restarts the timer.
  useEffect(() => {
    if (query === urlQuery) return;
    const timer = setTimeout(() => commitQuery(query), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [commitQuery, query, urlQuery]);

  const submitQuery = useCallback(() => {
    if (query !== urlQuery) commitQuery(query);
  }, [commitQuery, query, urlQuery]);

  // The URL catching up, or changing underneath us (back button, a pasted link).
  useEffect(() => {
    const { pending: rest, adopt } = echo.receive(pending.current, urlQuery);
    pending.current = rest;
    if (adopt) setQuery(urlQuery);
  }, [urlQuery]);

  const updateFilters = useCallback(
    (next: Partial<PageFilters>) => {
      writeQuery(filterParams({ ...filters, ...next }));
    },
    [filters, params, writeQuery],
  );

  const filtersHref = useCallback(
    (next: Partial<PageFilters>) => {
      const query = filterParams({ ...filters, ...next }).toString();
      return query ? `${pathname}?${query}` : pathname;
    },
    [filters, params, pathname],
  );

  //----------------------------------------------------------------------------
  // Fetch
  //----------------------------------------------------------------------------

  // A string, not the object: memoising on object identity would refetch every render.
  const filterQuery = useMemo(() => filterParams(filters).toString(), [filters]);

  // Held so a cleared row stays cleared without a refetch that would rebuild a hundred rows
  // to unset one boolean.
  const { cleared, clear: clearDirty } = useClearDirty("readables");

  // Held in refs so the callbacks below read the current view without being
  // rebuilt on every filter change.
  const filterQueryRef = useRef(filterQuery);
  filterQueryRef.current = filterQuery;
  const pageRef = useRef(page);
  pageRef.current = page;

  const [empty, setEmpty] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);

    const search = new URLSearchParams(filterQuery);
    if (page > 1) search.set("page", String(page));

    fetch(withLang(place, `/api/readables/search?${search}`), { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        // 503 with a code, not a crash: "nobody has run the import yet" is a deployment
        // state, and the route says so rather than leaving this to guess from a 500.
        if (response.status === 503 && data?.code === "corpus_empty") {
          setEmpty(data.error as string);
          setResult(null);
        } else {
          setEmpty(null);
          // An error body is no result: a team renamed since the page loaded answers 404.
          setResult(response.ok ? (data as SearchResult) : null);
        }
        setLoading(false);
      })
      .catch((err: Error) => {
        if (err.name !== "AbortError") setLoading(false);
      });

    return () => controller.abort();
  }, [filterQuery, page, place]);

  const refetch = useCallback(() => {
    const search = new URLSearchParams(filterQueryRef.current);
    if (pageRef.current > 1) search.set("page", String(pageRef.current));
    fetch(withLang(place, `/api/readables/search?${search}`))
      .then(async (response) => {
        if (response.ok) setResult((await response.json()) as SearchResult);
      })
      .catch(() => {});
  }, [place]);

  /**
   * Fetch these rows again by id and swap them in where they sit, so a row the change moved
   * out of the filter stays until the filter is asked again. See lib/row-refresh.
   */
  const refreshRows = useCallback(
    async (ids: string[]) => {
      const fresh = await fetchRows<ResultLine>(
        (id) => withLang(place, `/api/readables/search?${new URLSearchParams({ line: id })}`),
        ids,
      );
      setResult((current) =>
        current && { ...current, lines: patchRows(current.lines, fresh, (row) => row.id, (row) => row.id) },
      );
    },
    [place],
  );

  // Fetched again: a page another language still has comes back in English.
  const deleteLine = useDeleteLine((target) => void refreshRows([target.lineId]));

  // Laid over the row at once, then fetched again for the server's view of it.
  const overridden = useCallback(
    (lineId: string, text: string | null) => {
      setOverriding(null);
      setResult((current) => current && { ...current, lines: withTextOverride(current.lines, lineId, text) });
      // A finished regeneration's version would hide that the new words make its take stale.
      setRowStates((current) => {
        if (current[lineId]?.phase !== "done") return current;
        const { [lineId]: _done, ...rest } = current;
        return rest;
      });
      void refreshRows([lineId]);
    },
    [refreshRows],
  );

  //----------------------------------------------------------------------------
  // Regeneration
  //----------------------------------------------------------------------------

  // What the plan allows and what is left of it, for the confirmation dialog. Shared with
  // the other sections because it is one account and one budget.
  useEffect(() => {
    if (!canRegenerate) return;
    const controller = new AbortController();
    void fetchGenerationStatus(place, controller.signal).then(setStatus);
    return () => controller.abort();
  }, [canRegenerate, place]);

  /**
   * One page, awaited.
   *
   * Straight through without a quote: it is one click, it is cheap, and the archive makes
   * it reversible. Anything larger goes through the queue below.
   */
  const regenerateOne = useCallback(
    (line: ResultLine) => {
      setRowStates((state) => ({ ...state, [line.id]: { phase: "busy" } }));

      fetch(withLang(place, "/api/readables/regenerate"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lineId: line.id }),
      })
        .then(async (response) => {
          const data = (await response.json().catch(() => ({}))) as {
            ok?: boolean;
            version?: number;
            error?: string;
            code?: string;
          };

          // Nothing was attempted and nothing was billed, so the row goes back to how it
          // was rather than wearing an error for a piece of missing setup.
          const needsKey = noApiKeyMessage(response.status, data);
          if (needsKey) {
            setKeyRequired(needsKey);
            setRowStates((state) => {
              const { [line.id]: _dropped, ...rest } = state;
              return rest;
            });
            return;
          }

          if (!response.ok || !data.ok || data.version === undefined) {
            setRowStates((state) => ({
              ...state,
              [line.id]: { phase: "error", message: data.error ?? "failed" },
            }));
            return;
          }

          setRowStates((state) => ({
            ...state,
            [line.id]: { phase: "done", version: data.version! },
          }));
          setVersions((state) => ({ ...state, [line.id]: data.version! }));
          void refreshRows([line.id]);
        })
        .catch((err: Error) => {
          setRowStates((state) => ({
            ...state,
            [line.id]: { phase: "error", message: String(err.message ?? err) },
          }));
        });
    },
    [refreshRows, place],
  );

  /**
   * Quote first, always.
   *
   * The ids cover every page the filter matches -- minus the ones nothing can voice, which
   * the route drops -- fetched at click time, and the estimate is computed from them here
   * rather than asked for.
   */
  /** Every dirty page the current filter matches, not just this screen's. */
  const clearAllDirty = useCallback(() => {
    fetch(withLang(place, `/api/readables/search?${new URLSearchParams(filterQueryRef.current)}&ids=1`))
      .then((response) => response.json())
      .then(({ dirtyFiles }: { dirtyFiles?: string[] }) => clearDirty(dirtyFiles ?? []))
      .catch(() => {});
  }, [clearDirty, place]);

  /** Open the quote on the click under `label`, and fill it in when the pages `search` matches land. */
  const quote = useCallback((search: URLSearchParams, label: (pages: number) => string, matched: number, bookId?: string) => {
    const request = ++batchRequest.current;
    setPendingBatch({ label: label(matched), estimate: null, lineIds: [], bookId });
    const settle = (next: (open: Batch) => Batch) =>
      setPendingBatch((open) => (open && request === batchRequest.current ? next(open) : open));

    fetch(withLang(place, `/api/readables/search?${search}&ids=1`))
      .then((response) => response.json())
      .then(({ ids, totalChars }: { ids: string[]; totalChars: number }) => {
        const rate = status?.rate ?? { rate: LIST_RATE, samples: 0, modelId: null };
        settle(() => ({
          label: label(ids.length),
          // Pages and files are the same count: one page is one file. The quests side has
          // to tell them apart because many of its files are spoken by several NPCs.
          estimate: estimateTotals(
            { lines: ids.length, files: ids.length, characters: totalChars },
            rate,
          ),
          lineIds: ids,
          bookId,
        }));
      })
      .catch(() => settle((open) => ({ ...open, failed: true })));
  }, [status, place]);

  const askToRegenerateAll = useCallback(() => {
    if (!result || result.total === 0) return;
    quote(
      new URLSearchParams(filterQueryRef.current),
      (pages) => `all ${pages.toLocaleString()} voiceable pages`,
      result.total,
    );
  }, [result, quote]);

  /** Every page of the book, whatever the filter shows of it. */
  const askToRegenerateBook = useCallback(
    (line: ResultLine) => quote(filterParams({ bookId: line.bookId }), () => line.title, line.pageCount, line.bookId),
    [quote],
  );

  /** A book in one reading, awaited like a page. */
  const regenerateWhole = useCallback(
    async (bookId: string, lineIds: string[]) => {
      const mark = (state: RowState | null) =>
        setRowStates((states) => {
          const next = { ...states };
          for (const id of lineIds) {
            if (state) next[id] = state;
            else delete next[id];
          }
          return next;
        });
      mark({ phase: "busy" });
      try {
        const response = await fetch(withLang(place, "/api/readables/regenerate/book"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ bookId }),
        });
        const data = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          pages?: { lineId: string; version: number }[];
          error?: string;
          code?: string;
        };
        const needsKey = noApiKeyMessage(response.status, data);
        if (needsKey) {
          setKeyRequired(needsKey);
          mark(null);
        } else if (!data.ok || !data.pages) {
          mark({ phase: "error", message: data.error ?? "failed" });
          // Storing can fail part way, with the first pages already replaced.
          void refreshRows(lineIds);
        } else {
          const made = data.pages;
          mark(null);
          setRowStates((states) => ({
            ...states,
            ...Object.fromEntries(made.map(({ lineId, version }) => [lineId, { phase: "done" as const, version }])),
          }));
          setVersions((versions) => ({
            ...versions,
            ...Object.fromEntries(made.map(({ lineId, version }) => [lineId, version])),
          }));
          void refreshRows(made.map(({ lineId }) => lineId));
        }
      } catch (error) {
        mark({ phase: "error", message: error instanceof Error ? error.message : String(error) });
      }
    },
    [refreshRows, place],
  );

  /** Hand the batch to the queue. The ids are the ones the estimate was built from. */
  const startBatch = useCallback(async () => {
    if (!pendingBatch?.estimate) return;
    const { lineIds, label, bookId } = pendingBatch;
    setPendingBatch(null);
    if (bookId) return regenerateWhole(bookId, lineIds);
    setQueueNote(null);

    const queued = await queueBatch({ source: "readables", lineIds }, label, place);

    if (!queued) {
      // No reason offered because none was given: the route refused for a cause this
      // response does not carry, and inventing one would be a guess dressed as an answer.
      setQueueNote(t.catalogue.queueFailed);
    } else if ("error" in queued) {
      // The key dialog only for a missing key; a refusal about the team's storage is a note.
      if (queued.noKey) setKeyRequired(queued.error);
      else setQueueNote(queued.error);
    } else if (queued.skipped > 0) {
      setQueueNote(`${queued.skipped.toLocaleString()} already queued`);
    }

    const snapshot = await fetchQueue(place, cursor.current);
    if (snapshot) {
      cursor.current = snapshot.cursor;
      setQueue(snapshot);
    }
  }, [pendingBatch, place, regenerateWhole]);

  /**
   * The queue, polled.
   *
   * Two seconds while there is work and fifteen while there is not, so an idle page is not
   * asking the database forty times a minute for the same empty answer. Each finished page
   * is fetched again as it lands, the way a click's result is.
   */
  useEffect(() => {
    if (!canRegenerate) return;

    let timer: ReturnType<typeof setTimeout>;
    let cancelled = false;
    let active = false;
    const controller = new AbortController();

    async function poll() {
      const snapshot = await fetchQueue(place, cursor.current, controller.signal);
      if (cancelled) return;

      if (snapshot) {
        active = snapshot.active;
        cursor.current = snapshot.cursor;
        setQueue(snapshot);
        // Only this section's, in this page's language: the queue carries all of them.
        const mine = snapshot.finished.filter((job) => job.source === "readables" && job.lang === lang);
        if (mine.length > 0) {
          setVersions((state) => {
            const next = { ...state };
            for (const job of mine) next[job.lineId] = job.version;
            return next;
          });
          void refreshRows(mine.map((job) => job.lineId));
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
  }, [canRegenerate, refreshRows, lang]);

  //----------------------------------------------------------------------------
  // Playback
  //----------------------------------------------------------------------------

  const play = useCallback((line: ResultLine) => {
    setCurrent(line);
    // The <audio> src follows `current`, so play only once React has committed it. React
    // queues its own flush as a microtask when setCurrent is called, which is before this
    // one, so by the time this runs the element is pointing at the new clip.
    queueMicrotask(() => void audio.current?.play().catch(() => {}));
  }, []);

  /** A row's button. Not `play` itself, which j and k also call, and must never pause. */
  const toggle = (line: ResultLine) => {
    if (sounding && line.id === current?.id) audio.current?.pause();
    else play(line);
  };

  //----------------------------------------------------------------------------
  // Render
  //----------------------------------------------------------------------------

  const pageCount = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;
  const showRecordings = result?.recordable === true;

  if (empty) {
    return (
      <p className="text-muted-foreground max-w-xl text-sm">
        {empty}
      </p>
    );
  }

  return (
    <>
      <div className="bs-wide">

        <SearchBar
          books={books}
          filters={filters}
          query={query}
          inputRef={searchInput}
          onQueryChange={setQuery}
          onQuerySubmit={submitQuery}
          onChange={updateFilters}
          onClearAll={() => writeQuery(new URLSearchParams())}
          canTriage={canTriage}
          madeBy={result?.madeBy}
          recordable={showRecordings}
          counts={result?.counts}
        />

        {showRecordings && <RecordingDropZone source="readables" onUploaded={refetch} />}

        {/* A line id has no dropdown to sit in - it arrives by link from /reports - so
            without this the list would be narrowed with nothing on the page saying so. */}
        {filters.line && (
          <div className="text-muted-foreground mt-3 flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs">
            <span>
              {t.catalogue.showingOne} <span className="font-mono">{filters.line}</span>
            </span>
            <Button size="sm" variant="ghost" onClick={() => updateFilters({ line: undefined })}>
              {t.catalogue.showEverything}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 pb-1">
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            {result && result.dirty > 0 && `${result.dirty.toLocaleString()} pronunciation`}
            {loading && result && <Refreshing />}
          </div>
          {/* Beside the counts, and only for someone who could act on it. */}
          {canRegenerate && result && result.dirty > 0 && (
            <Button size="sm" variant="ghost" onClick={clearAllDirty}>
              Clear {result.dirty.toLocaleString()} marks
            </Button>
          )}
          {canRegenerate && result && result.total > 0 && (
            <BatchGenerate total={result.total} state={filters.state} noun="page" onClick={askToRegenerateAll} />
          )}
        </div>

        <Pagination page={page} pageCount={pageCount} onPage={(next) => updateUrl({ page: next })} />
      </div>

      <Wide>
        {loading && !result ? (
          <Loading what="pages" />
        ) : result && result.lines.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t.catalogue.emptyFilters}</p>
        ) : (
          result && (
            <div aria-busy={loading} className={`transition-opacity ${loading ? "opacity-60" : ""}`}>
              <BookList
                // Cleared in this session laid over the fetched rows, the way the places
                // explorer lays a rewrite over its own: the search said what was true when it
                // ran.
                lines={result.lines.map((line) => {
                  let row = cleared.has(line.file) ? { ...line, dirty: false } : line;
                  // A rewritten page is stale by definition -- its text no longer hashes to
                  // what was spoken -- so the state moves with the text rather than waiting
                  // for a refetch.
                  if (line.id in rewritten) {
                    const text = rewritten[line.id];
                    row = {
                      ...row,
                      text,
                      chars: text.length,
                      state: rewrittenState(row.state),
                    };
                  }
                  return row;
                })}
                current={current}
                sounding={sounding}
                showTakes={ai}
                showMadeBy={ai && result.madeBy !== undefined}
                showRecordings={showRecordings}
                onRecordingChanged={(line) => void refreshRows([line.id])}
                canRegenerate={canRegenerate}
                canOverride={canOverride}
                canEdit={canEdit}
                canTriage={canTriage}
                rowStates={rowStates}
                onPlay={toggle}
                onClearDirty={(line) => clearDirty([line.file])}
                onDelete={
                  deleteLine.open &&
                  ((line) =>
                    deleteLine.open?.({
                      source: "readables",
                      lineId: line.id,
                      subject: fill(t.catalogue.row.actions.pageSubject, { page: line.pageNumber, title: line.title }),
                      text: line.text,
                    }))
                }
                onRegenerate={regenerateOne}
                onRegenerateBook={askToRegenerateBook}
                onSelectBook={(line) => updateFilters({ bookId: line.bookId })}
                bookHref={(line) => filtersHref({ bookId: line.bookId })}
                onReport={setReportFor}
                onEditText={setEditFor}
                onOverride={setOverriding}
                onOverrideAnswered={(line) => void refreshRows([line.id])}
                onRename={
                  lang !== BASE_LANG && canEdit
                    ? (l) => {
                        // A page without an owner is named by no entity.
                        if (!l.ownerKind) return;
                        setNaming(
                          {
                            kind: ownerEntityKind(l.ownerKind),
                            entityId: String(l.ownerIds[0]),
                            title: l.title,
                            subtitle: `${l.ownerKind} ${l.ownerIds[0]}`,
                            english: l.englishTitle ?? l.title,
                            current: l.missing?.title ? null : l.title,
                          },
                        );
                      }
                    : null
                }
                onRestored={(line, version) => {
                  // The player's cache buster, so the clip that was just put back is the one
                  // that plays rather than the take it replaced -- the file name does not move.
                  setVersions((state) => ({ ...state, [line.id]: version }));
                  void refreshRows([line.id]);
                }}
              />
            </div>
          )
        )}
      </Wide>

      <div className="bs-wide">
        <Pagination page={page} pageCount={pageCount} onPage={(next) => updateUrl({ page: next })} />
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20" {...events}>
        <RegenerationPanel
          queue={queue}
          note={queueNote}
          onStop={() => void stopQueue(place)}
          onDismiss={() => setQueueNote(null)}
        />
        <Player
          line={current}
          version={current ? (versions[current.id] ?? current.take?.version) : undefined}
          audioRef={audio}
        />
      </div>

      <PageTextDialog
        line={editFor}
        onClose={() => setEditFor(null)}
        onSaved={(line, text) => setRewritten((current) => ({ ...current, [line.id]: text }))}
      />

      {deleteLine.dialog}

      <TextOverrideDialog
        source="readables"
        line={
          overriding && {
            lineId: overriding.id,
            original: rewritten[overriding.id] ?? overriding.text,
            override: overriding.override?.text ?? null,
          }
        }
        onSaved={overridden}
        onCancel={() => setOverriding(null)}
      />

      <TranslateDialog
        subject={naming}
        onClose={() => setNaming(null)}
        // A title is on every page its owner has.
        onSaved={() => {
          if (!naming) return;
          const { kind, entityId } = naming;
          void refreshRows(
            (result?.lines ?? [])
              .filter((line) => line.ownerKind && ownerEntityKind(line.ownerKind) === kind && String(line.ownerIds[0]) === String(entityId))
              .map((line) => line.id),
          );
        }}
      />

      <ReportDialog
        subject={reportFor && { source: "readables", line: reportFor }}
        onClose={() => setReportFor(null)}
      />

      <RegenerateDialog
        pending={pendingBatch}
        status={status}
        onConfirm={() => void startBatch()}
        onCancel={() => setPendingBatch(null)}
      />
      <ApiKeyRequiredDialog message={keyRequired} onClose={() => setKeyRequired(null)} />
    </>
  );
}
