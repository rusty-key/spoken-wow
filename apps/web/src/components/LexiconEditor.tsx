"use client";

import { Loader2, Pencil, RefreshCw, Search, StickyNote, Trash2, Undo2, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Toaster, useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { useSettled } from "@/components/useSettled";
import type { EffectiveLexicon } from "@/lib/generation/dictionary";
import { fishUse, type FishUse } from "@/lib/generation/fish-lexicon";
import {
  honoursPhonemes,
  kindOf,
  PHONEME_MODELS,
  sameEntry,
  type LexiconEntry,
} from "@/lib/generation/lexicon";
import type { CacheState } from "@/lib/generation/preview";
import { PREVIEW_MODES, type PreviewMode } from "@/lib/generation/preview-modes";
import { BASE_LANG, localeHref, withLang } from "@/lib/lang";
import { placesHref, questsHref, readablesHref } from "@/lib/links";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

type Synced = Omit<EffectiveLexicon, "entries"> & { syncError?: string | null };

const PHONEME_MODEL_LIST = new Intl.ListFormat("en", { type: "conjunction" }).format(PHONEME_MODELS);

const EMPTY_CACHE: CacheState = { word: false, sentence: false };

/** Which previews exist, and why the account's voices could not be read if they could not. */
type CacheRead = { cache: Record<string, CacheState>; error: string | null };

/**
 * What every field in an open row shares.
 *
 * Focus is the border alone rather than the ring Input draws by default: a ring is painted
 * outside the border, and these fields sit edge to edge inside a bordered list, so the first
 * and last one's ring was drawn under its neighbour and read as a half-missing outline.
 *
 * The placeholder is italic because "silent G" in an empty note is otherwise hard to tell from a
 * note that says silent G.
 */
const FIELD =
  "h-7 text-sm placeholder:italic focus-visible:ring-0 focus-visible:border-ring";

type OkFilter = "all" | "yes" | "no";

const OK_FILTERS: OkFilter[] = ["all", "yes", "no"];

/** How long after the last save the upload waits, so a run of quick edits is one upload. */
const UPLOAD_DELAY_MS = 1500;

/**
 * Where this name is spoken, in each explorer.
 *
 * A name is said in all three corpora, and a respelling that suits a quest line suits the
 * zone intro and the book page too - so all three are one click away rather than only the
 * one this page happened to link to first.
 *
 * The text-only scope is the question being asked here: not which NPC is called Gnomeregan,
 * but which lines say it. It is `filter` in quests and `field` in the other two - three
 * filter vocabularies, three modules - which is why each link goes through its own helper.
 * The URL is each explorer's own source of truth for a search, so these are working deep
 * links rather than pages that arrive blank and have to be retyped into.
 */
const SECTIONS = [
  { letter: "Q", what: "questLines", href: (q: string) => questsHref({ q, filter: "text" }) },
  { letter: "Z", what: "zoneLore", href: (q: string) => placesHref({ q, field: "text" }) },
  { letter: "B", what: "bookPages", href: (q: string) => readablesHref({ q, field: "text" }) },
] as const;

// Starts as a respelling, not IPA. Anyone who can write IPA can switch in one click, and
// everyone else would otherwise meet an empty box they have no way to fill.
const BLANK: LexiconEntry = {
  grapheme: "",
  alias: "",
  confidence: "check",
};

/** An entry on the page. The id is the page's own: a name can be edited, so it cannot be the key. */
type Item = {
  id: number;
  /** The entry as the database holds it, null until a new one is saved. */
  stored: LexiconEntry | null;
  /** The name a new entry opens with. */
  seed?: string;
  /** Removed from the database, and still standing in the list so it can be put back. */
  removed?: boolean;
};

/** Why a save did not land, or null when it did. */
type SaveError = string | null;

type Save = (id: number, before: LexiconEntry | null, after: LexiconEntry | null) => Promise<SaveError>;

const COLLATOR = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

function soundOf(entry: LexiconEntry): string {
  return entry.alias ? `“${entry.alias}”` : `/${entry.ipa}/`;
}

type PreviewMeta = {
  mode: PreviewMode;
  spoken: string;
  sentence: string;
  source: { npcName: string; lineId: string } | null;
  cached: boolean;
  characters: number;
  credits: number | null;
};

type Play = (id: number, entry: LexiconEntry, mode: PreviewMode, force?: boolean) => Promise<void>;

/**
 * Rendering one entry and playing it.
 *
 * Owned here rather than by each row so that only one preview is ever audible. What it costs is
 * reported by toast: a line of text in the row would move the next button just as someone
 * reaches for it.
 */
function usePreview(onCached: (grapheme: string, mode: PreviewMode) => void) {
  const t = useUiText().lexicon;
  const place = usePlace();
  const toast = useToast();
  const [busy, setBusy] = useState<{ id: number; mode: PreviewMode } | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const url = useRef<string | null>(null);

  const release = useCallback(() => {
    audio.current?.pause();
    // Object URLs are not garbage collected while the document lives, so a page left open
    // through fifty previews would hold fifty mp3s in memory.
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
  }, []);

  useEffect(() => release, [release]);

  const play = useCallback<Play>(
    async (id, entry, mode, force = false) => {
      release();
      setBusy({ id, mode });
      const failed = (detail: string) =>
        toast({ tone: "error", title: fill(t.previewFailed, { name: entry.grapheme }), detail });
      try {
        const response = await fetch(withLang(place, "/api/generation/lexicon/preview"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entry, mode, force }),
        });
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          failed(body.error ?? fill(t.requestFailed, { status: response.status }));
          return;
        }

        const header = response.headers.get("X-Preview");
        const meta = header ? (JSON.parse(decodeURIComponent(header)) as PreviewMeta) : null;

        // Silence on a cache hit is the point: nothing was spent, so there is nothing to say.
        if (meta && !meta.cached) {
          toast({
            tone: "info",
            title: `${meta.characters} characters${
              meta.credits === null ? "" : `, ${meta.credits} credits`
            }`,
            detail:
              meta.mode === "word"
                ? fill(t.onItsOwn, { name: entry.grapheme })
                : meta.source
                  ? `${meta.source.npcName}: “${meta.sentence}”`
                  : t.invented,
          });
        }
        if (meta) onCached(entry.grapheme, meta.mode);

        url.current = URL.createObjectURL(await response.blob());
        audio.current = new Audio(url.current);
        await audio.current.play();
      } catch (caught) {
        failed(caught instanceof Error ? caught.message : String(caught));
      } finally {
        setBusy(null);
      }
    },
    [onCached, place, release, t, toast],
  );

  return { play, busy };
}

type UploadState = "idle" | "uploading" | "done";

/**
 * Uploads the lexicon a moment after the last save, so nobody has to remember to.
 *
 * One upload at a time: ElevenLabs is sent the whole lexicon, and two at once would race. A save
 * made while one runs is carried by another after it, whose result is the one that counts.
 */
function useUpload(initial: Synced) {
  const place = usePlace();
  const t = useUiText().lexicon;
  const [synced, setSynced] = useState<Synced>(initial);
  const [state, setState] = useState<UploadState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const running = useRef(false);
  const waiting = useRef(false);
  const url = withLang(place, "/api/generation/lexicon");

  const upload = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    if (running.current) {
      waiting.current = true;
      return;
    }
    running.current = true;
    setState("uploading");
    do {
      waiting.current = false;
      let result: Partial<Synced> & { sync: Synced["sync"] };
      try {
        const response = await fetch(url, { method: "POST" });
        const body = await response.json();
        result = response.ok
          ? body
          : { sync: "pending", syncError: body.error ?? fill(t.requestFailed, { status: response.status }) };
      } catch (caught) {
        result = { sync: "pending", syncError: caught instanceof Error ? caught.message : String(caught) };
      }
      if (!waiting.current) setSynced((current) => ({ ...current, ...result }));
    } while (waiting.current);
    running.current = false;
    setState("done");
  }, [t, url]);

  /** A save landed: upload it once the saves stop coming. */
  const saved = useCallback(() => {
    waiting.current = true;
    setState("uploading");
    if (timer.current) clearTimeout(timer.current);
    if (!running.current) timer.current = setTimeout(() => void upload(), UPLOAD_DELAY_MS);
  }, [upload]);

  // Leaving inside the delay would strand the save un-uploaded, so it is sent on the way out.
  useEffect(() => {
    const flush = () => {
      if (!waiting.current || running.current) return;
      waiting.current = false;
      if (timer.current) clearTimeout(timer.current);
      void fetch(url, { method: "POST", keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [url]);

  return { synced, state, upload, saved };
}

/**
 * The pronunciation lexicon, and the one place it can be corrected without a deploy.
 *
 * Every change saves itself: Save on an open row, the OK box, Remove and Undo each store that one
 * entry. Rows are read-only until opened, because their text is selected and copied, and a stray
 * keystroke would ship as a mispronunciation.
 */
export default function LexiconEditor(props: {
  initial: EffectiveLexicon;
  modelId: string;
  initialCache: Promise<CacheRead> | null;
}) {
  // A shell, because useToast has to find a provider above the component that calls it and
  // the editor itself is what raises the toasts.
  return (
    <Toaster>
      <Editor {...props} />
    </Toaster>
  );
}

function Editor({
  initial,
  modelId,
  initialCache,
}: {
  initial: EffectiveLexicon;
  /** The model generation actually uses, which decides whether any of this takes effect. */
  modelId: string;
  /**
   * Which previews already exist, resolved on the server (see previewCache) and streamed in
   * after the page, since it waits on the ElevenLabs account. Null when there is no account
   * to read, which leaves every preview unmarked.
   */
  initialCache: Promise<CacheRead> | null;
}) {
  const t = useUiText().lexicon;
  const place = usePlace();
  const [items, setItems] = useState<Item[]>(() =>
    initial.entries.map((stored, id) => ({ id, stored })),
  );
  const nextId = useRef(initial.entries.length);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  /**
   * Rows that keep their place whatever their entry now says, under the name they sorted by when
   * they were touched. Without it a row leaves the moment it is saved: a new name jumps to its
   * letter, and one marked OK drops out of the Not OK list. Let go when the filter changes.
   */
  const [held, setHeld] = useState<ReadonlyMap<number, string>>(new Map());
  const [query, setQuery] = useState("");
  const needle = useDeferredValue(query.trim().toLowerCase());
  const [ok, setOk] = useState<OkFilter>("all");
  const [saving, setSaving] = useState(0);
  const uploads = useUpload(initial);

  // What the server found, plus what has been rendered since, so a re-roll button lights up
  // the moment the take it would replace exists - even while the server's answer is pending.
  const read = useSettled(initialCache);
  const reading = initialCache !== null && read === undefined;
  const readError = read && ("error" in read ? read.error : read.value.error);
  const [rendered, setRendered] = useState<Record<string, CacheState>>({});
  const cache = useMemo(() => {
    const merged = { ...(read && "value" in read ? read.value.cache : {}) };
    for (const [grapheme, state] of Object.entries(rendered)) {
      const found = merged[grapheme] ?? EMPTY_CACHE;
      merged[grapheme] = {
        word: found.word || state.word,
        sentence: found.sentence || state.sentence,
      };
    }
    return merged;
  }, [read, rendered]);
  const onCached = useCallback(
    (grapheme: string, mode: PreviewMode) =>
      setRendered((current) => ({
        ...current,
        [grapheme]: { ...(current[grapheme] ?? EMPTY_CACHE), [mode]: true },
      })),
    [],
  );
  const preview = usePreview(onCached);

  const hold = useCallback((id: number, name: string) => {
    setHeld((current) => (current.has(id) ? current : new Map(current).set(id, name)));
  }, []);

  const openRow = useCallback(
    (id: number, name: string) => {
      hold(id, name);
      setOpen((current) => new Set(current).add(id));
    },
    [hold],
  );

  const closeRow = useCallback((id: number) => {
    setOpen((current) => new Set([...current].filter((other) => other !== id)));
  }, []);

  const drop = useCallback(
    (id: number) => {
      setItems((current) => current.filter((item) => item.id !== id));
      closeRow(id);
    },
    [closeRow],
  );

  // One save at a time. The lexicon is one row in the database, so saves sent together would
  // collide there and some would be refused.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const uploadSaved = uploads.saved;
  const save = useCallback<Save>(
    (id, before, after) => {
      const send = async (): Promise<SaveError> => {
        try {
          const response = await fetch(withLang(place, "/api/generation/lexicon"), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ before, after }),
          });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) {
            if (response.status === 409 && "stored" in body && before) {
              const stored = body.stored as LexiconEntry | null;
              setItems((current) => current.map((item) => (item.id === id ? { ...item, stored } : item)));
              return stored
                ? fill(t.changedElsewhere, { name: before.grapheme, sound: soundOf(stored) })
                : fill(t.removedElsewhere, { name: before.grapheme });
            }
            return body.error ?? fill(t.requestFailed, { status: response.status });
          }
          setItems((current) =>
            current.map((item) => {
              if (item.id !== id) return item;
              return after ? { id, stored: body.entry as LexiconEntry } : { ...item, removed: true };
            }),
          );
          if (body.sync !== "synced") uploadSaved();
          return null;
        } catch (caught) {
          return caught instanceof Error ? caught.message : String(caught);
        }
      };
      if (before) hold(id, before.grapheme);
      setSaving((n) => n + 1);
      const result = queue.current.then(send).finally(() => setSaving((n) => n - 1));
      queue.current = result;
      return result;
    },
    [hold, place, t, uploadSaved],
  );

  const unsaved = useRef(new Set<number>());
  const onUnsaved = useCallback((id: number, changed: boolean) => {
    if (changed) unsaved.current.add(id);
    else unsaved.current.delete(id);
  }, []);
  const savingNow = useRef(0);
  savingNow.current = saving;
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (unsaved.current.size || savingNow.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  const rows = useMemo(() => {
    const matches = ({ id, stored }: Item) => {
      if (held.has(id)) return true;
      if (!stored) return false;
      const confirmed = stored.confidence === "high";
      if (ok === "yes" && !confirmed) return false;
      if (ok === "no" && confirmed) return false;
      return [stored.grapheme, stored.ipa ?? stored.alias ?? "", stored.note ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    };
    const name = (item: Item) => held.get(item.id) ?? item.stored?.grapheme ?? "";
    return items
      .filter(matches)
      .sort((a, b) => COLLATOR.compare(name(a), name(b)) || b.id - a.id);
  }, [items, held, needle, ok]);

  const entries = useMemo(
    () => items.flatMap((item) => (item.stored && !item.removed ? [item.stored] : [])),
    [items],
  );
  const checks = entries.filter((entry) => entry.confidence === "check").length;
  const shown = rows.filter((item) => item.stored && !item.removed).length;

  /** Open rows stay, or typing in the filter would throw away what is typed in them. */
  function letGo() {
    setHeld((current) => new Map([...current].filter(([id]) => open.has(id))));
    setItems((current) => (current.some((item) => item.removed) ? current.filter((item) => !item.removed) : current));
  }

  function add(grapheme = "") {
    const id = nextId.current++;
    letGo();
    setItems((current) => [...current, { id, stored: null, seed: grapheme }]);
    // Held under no name, which sorts first: a new entry stays at the top, saved or not.
    openRow(id, "");
    setQuery("");
    setOk("all");
  }

  /**
   * Arrive with a name already in the box: /issues links here with ?grapheme=Kel'Theril. Once
   * per name, or it would reopen a row someone had closed.
   */
  const requested = useSearchParams().get("grapheme");
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (!requested || seeded.current === requested) return;
    seeded.current = requested;

    const existing = items.find(
      ({ stored }) => stored?.grapheme.toLowerCase() === requested.toLowerCase(),
    );
    if (existing) openRow(existing.id, existing.stored!.grapheme);
    else add(requested);
    // Runs once per requested name; reacting to every edit is what the guard exists to prevent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);

  return (
    <div className="space-y-4">
      <SyncBanner
        synced={uploads.synced}
        entries={entries.length}
        modelId={modelId}
        phonemes={entries.filter((entry) => kindOf(entry) === "ipa").length}
        busy={uploads.state === "uploading"}
        onRetry={() => void uploads.upload()}
      />

      {reading && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
          <Loader2 className="size-3 animate-spin" aria-hidden />
          {t.readingPreviews}
        </p>
      )}
      {readError && (
        <p role="alert" className="text-destructive text-xs">
          {t.readError} {readError}
        </p>
      )}

      {/* Sticky, so adding a name and seeing that it saved never needs a scroll. */}
      <div className="bg-background sticky top-(--nav-h,0px) z-10 flex flex-wrap items-center gap-2 py-2">
        <Input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            letGo();
          }}
          placeholder={t.filter}
          className="max-w-xs"
          aria-label={t.filterLabel}
        />
        <div className="flex items-center gap-1" role="group" aria-label={t.filterByOk}>
          {OK_FILTERS.map((value) => (
            <Button
              key={value}
              size="sm"
              variant={ok === value ? "secondary" : "ghost"}
              aria-pressed={ok === value}
              onClick={() => {
                setOk(value);
                letGo();
              }}
            >
              {t.okFilters[value]}
              {value === "no" && ` · ${checks}`}
            </Button>
          ))}
        </div>
        <Button size="sm" onClick={() => add()}>
          {t.addName}
        </Button>
        <SaveStatus saving={saving > 0} upload={uploads.state} sync={uploads.synced.sync} />
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">
          {shown === entries.length
            ? fill(t.entryCount, { n: entries.length })
            : fill(t.shownOf, { shown, all: entries.length })}
        </span>
      </div>

      <div className="rounded-md border">
        {/* Hidden where rows wrap onto a second line, since nothing lines up under it there. */}
        <div
          aria-hidden
          className="text-muted-foreground bg-muted/40 hidden items-center gap-3 border-b px-3 py-1.5 text-xs font-medium lg:flex"
        >
          <span className="w-4 shrink-0" title={t.confirmed}>
            {t.okFilters.yes}
          </span>
          <span className="w-40 shrink-0">{t.written}</span>
          <span className="w-52 shrink-0">{t.sound}</span>
        </div>

        {rows.length === 0 && (
          <p className="text-muted-foreground px-4 py-8 text-center text-sm">{t.nothingMatches}</p>
        )}

        <ul className="divide-y">
          {rows.map((item) =>
            item.removed && item.stored ? (
              <Tombstone key={item.id} id={item.id} entry={item.stored} save={save} onDismiss={drop} />
            ) : (
              <Row
                key={item.id}
                item={item}
                open={open.has(item.id)}
                cached={(item.stored && cache[item.stored.grapheme]) || EMPTY_CACHE}
                rendering={preview.busy?.id === item.id ? preview.busy.mode : null}
                play={preview.play}
                save={save}
                onOpen={openRow}
                onClose={closeRow}
                onDrop={drop}
                onUnsaved={onUnsaved}
              />
            ),
          )}
        </ul>
      </div>

      <p className="text-muted-foreground max-w-prose text-xs">{t.savingLede}</p>
    </div>
  );
}

/** Where the last change has got to. A failed upload is SyncBanner's to explain and retry. */
function SaveStatus({
  saving,
  upload,
  sync,
}: {
  saving: boolean;
  upload: UploadState;
  sync: Synced["sync"];
}) {
  const t = useUiText().lexicon;
  const busy = saving || upload === "uploading";
  const failed = !busy && upload === "done" && sync !== "synced";
  const text = saving
    ? t.saving
    : upload === "uploading"
      ? t.uploadingNow
      : failed
        ? t.pendingBefore
        : upload === "done"
          ? t.savedAndUploaded
          : "";
  return (
    <span
      role="status"
      className={cn(
        "flex items-center gap-1.5 text-xs",
        failed ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {busy && <Loader2 className="size-3 animate-spin" aria-hidden />}
      {text}
    </span>
  );
}

/**
 * Whether the entries on this page are the ones ElevenLabs is actually applying.
 *
 * Its own component because there are three independent ways this page can be showing
 * pronunciations that no generation will use — never uploaded, upload failed, or a model
 * that ignores phoneme rules — and each of them needs a different sentence.
 */
function SyncBanner(props: {
  synced: Synced;
  /** How many entries are stored. */
  entries: number;
  modelId: string;
  /** How many entries are IPA, and so depend on the model honouring phoneme rules. */
  phonemes: number;
  busy: boolean;
  onRetry: () => void;
}) {
  const t = useUiText().lexicon;
  const { modelId, phonemes } = props;
  return (
    <>
      {/* Counted rather than stated as a blanket warning: on a model without phoneme support the
          respelled entries still work. */}
      {!honoursPhonemes(modelId) && phonemes > 0 && (
        <Banner tone="warn">
          <span>
            {t.ignoresPhonemesBefore} <code>{modelId}</code>
            {fill(t.ignoresPhonemesAfter, { models: PHONEME_MODEL_LIST, n: phonemes })}
          </span>
        </Banner>
      )}
      <UploadBanner {...props} />
    </>
  );
}

function UploadBanner({
  synced: saved,
  entries,
  busy,
  onRetry,
}: {
  synced: Synced;
  entries: number;
  busy: boolean;
  onRetry: () => void;
}) {
  const t = useUiText().lexicon;
  if (!saved.seeded) {
    return (
      <Banner tone="error">
        <span>
          {t.notSeededBefore} <code>0008</code> {t.notSeededAfter}
        </span>
      </Banner>
    );
  }

  if (saved.sync === "never") {
    return (
      <Banner tone="warn">
        <span>
          {t.neverUploadedBefore} {entries} {t.neverUploadedAfter}
        </span>
        {/* A seeded lexicon arrives saved but never uploaded, and only a change uploads by itself. */}
        {entries > 0 && (
          <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>
            {busy ? t.uploadingNow : t.upload}
          </Button>
        )}
      </Banner>
    );
  }

  // Louder than a footnote, because this is the shape of the bug that made the whole page a
  // no-op for weeks: a dictionary in force, reporting success, holding a fraction of its rules.
  if (
    saved.sync === "synced" &&
    saved.rulesKept !== null &&
    saved.rulesSent !== null &&
    saved.rulesKept < saved.rulesSent
  ) {
    return (
      <Banner tone="error">
        <span>
          {fill(t.partial, { kept: saved.rulesKept, sent: saved.rulesSent })}
        </span>
        <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>
          {busy ? t.uploadingNow : t.uploadAgain}
        </Button>
      </Banner>
    );
  }

  if (saved.sync === "pending") {
    return (
      <Banner tone="error">
        <span>
          {t.pendingBefore}
          {saved.syncError ? `: ${saved.syncError}` : ""}
          {t.pendingAfter}
        </span>
        <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>
          {busy ? t.uploadingNow : t.retryUpload}
        </Button>
      </Banner>
    );
  }

  return (
    <p className="text-muted-foreground text-xs">
      {fill(t.inForceSince, {
        when: saved.syncedAt ? new Date(saved.syncedAt).toLocaleString() : "—",
      })}{" "}
      · {t.dictionaryWord} <code>{saved.locator?.dictionaryId}</code> · {t.versionWord}{" "}
      <code>{saved.locator?.versionId}</code>
      {saved.rulesKept !== null && <> · {fill(t.rules, { n: saved.rulesKept })}</>}
    </p>
  );
}

function Banner({ tone, children }: { tone: "warn" | "error"; children: React.ReactNode }) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-md border px-3 py-2 text-sm",
        tone === "warn"
          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
          : "border-destructive/40 bg-destructive/10 text-destructive",
      )}
    >
      {children}
    </div>
  );
}

/** Where an entry was, as tall as the row it replaces so that nothing below it moves. */
const Tombstone = memo(function Tombstone({
  id,
  entry,
  save,
  onDismiss,
}: {
  id: number;
  entry: LexiconEntry;
  save: Save;
  onDismiss: (id: number) => void;
}) {
  const t = useUiText().lexicon;
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function undo() {
    setBusy(true);
    const error = await save(id, null, entry);
    setBusy(false);
    if (error) {
      toast({ tone: "error", title: fill(t.saveFailed, { name: entry.grapheme }), detail: error });
    }
  }

  return (
    <li className="bg-destructive/5 text-muted-foreground flex min-h-10 items-center gap-3 px-3 text-sm">
      <span role="status" className="truncate">
        {fill(t.removed, { name: entry.grapheme })}
      </span>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void undo()}>
          <Undo2 className="size-3" aria-hidden /> {t.undo}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => onDismiss(id)}>
          {t.dismiss}
        </Button>
      </div>
    </li>
  );
});

type RowProps = {
  item: Item;
  open: boolean;
  cached: CacheState;
  /** The preview of this row being rendered, if one is. */
  rendering: PreviewMode | null;
  play: Play;
  save: Save;
  onOpen: (id: number, name: string) => void;
  onClose: (id: number) => void;
  onDrop: (id: number) => void;
  onUnsaved: (id: number, changed: boolean) => void;
};

const ROW = "flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 lg:flex-nowrap";

/**
 * One entry, read or being edited.
 *
 * Memoised with every callback stable: Italian's lexicon has 2,000 rows, and drawing them all
 * again on a keystroke in one is a visible stutter.
 */
const Row = memo(function Row(props: RowProps) {
  const { item, open } = props;
  const pencil = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    // Closing removes the focused field, which would send a keyboard back to the top of the page.
    if (wasOpen.current && !open && document.activeElement === document.body) {
      pencil.current?.focus({ preventScroll: true });
    }
    wasOpen.current = open;
  }, [open]);

  if (open || !item.stored) return <OpenRow {...props} />;
  return <ReadRow {...props} entry={item.stored} pencil={pencil} />;
});

function ReadRow({
  item: { id },
  entry,
  pencil,
  cached,
  rendering,
  play,
  save,
  onOpen,
}: RowProps & { entry: LexiconEntry; pencil: React.RefObject<HTMLButtonElement | null> }) {
  const t = useUiText().lexicon;
  const lang = useLang();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function confirm(confirmed: boolean) {
    setBusy(true);
    const error = await save(id, entry, { ...entry, confidence: confirmed ? "high" : "check" });
    setBusy(false);
    if (error) {
      toast({ tone: "error", title: fill(t.saveFailed, { name: entry.grapheme }), detail: error });
    }
  }

  const editLabel = fill(t.editFor, { name: entry.grapheme });
  const noteLabel = fill(t.noteFor, { name: entry.grapheme });

  return (
    <li className={cn(ROW, "hover:bg-muted/50")}>
      <Checkbox
        checked={entry.confidence === "high"}
        disabled={busy}
        onCheckedChange={(value) => void confirm(value === true)}
        aria-label={fill(t.confirmedFor, { name: entry.grapheme })}
        className="shrink-0"
      />
      <span className="w-32 shrink-0 truncate text-sm font-medium sm:w-40" title={entry.grapheme}>
        {entry.grapheme}
      </span>
      <span
        className="text-primary-ink min-w-0 flex-1 truncate text-sm lg:w-52 lg:flex-none"
        title={soundOf(entry)}
      >
        {soundOf(entry)}
      </span>
      <Previews id={id} entry={entry} cached={cached} rendering={rendering} play={play} />
      <FishBadge use={fishUse(entry, lang)} />

      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {entry.note && (
          <Popover>
            <PopoverTrigger asChild>
              <Button
                size="icon-xs"
                variant="ghost"
                className="text-muted-foreground"
                title={entry.note}
                aria-label={noteLabel}
              >
                <StickyNote aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="text-sm" aria-label={noteLabel}>
              {entry.note}
            </PopoverContent>
          </Popover>
        )}
        <Button
          ref={pencil}
          size="icon-xs"
          variant="ghost"
          className="text-muted-foreground"
          title={editLabel}
          aria-label={editLabel}
          onClick={() => onOpen(id, entry.grapheme)}
        >
          <Pencil aria-hidden />
        </Button>
        <Lookups name={entry.grapheme} />
      </div>
    </li>
  );
}

/**
 * An entry being edited, in fields as wide as the text they replace.
 *
 * What is typed stays here until Save, so a half-typed name is never stored and several rows
 * can be open at once.
 */
function OpenRow({
  item: { id, stored, seed },
  cached,
  rendering,
  play,
  save,
  onClose,
  onDrop,
  onUnsaved,
}: RowProps) {
  const t = useUiText().lexicon;
  const [draft, setDraft] = useState<LexiconEntry>(() => stored ?? { ...BLANK, grapheme: seed ?? "" });
  const [opened] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<SaveError>(null);
  const changed = !sameEntry(draft, opened);
  useEffect(() => {
    onUnsaved(id, changed);
    return () => onUnsaved(id, false);
  }, [id, changed, onUnsaved]);

  // Read from which key is present rather than which is non-empty, so clearing the field does
  // not flip it to the other notation.
  const ipa = draft.ipa !== undefined;
  const name = draft.grapheme || t.thisEntry;
  const change = (part: Partial<LexiconEntry>) => setDraft((current) => ({ ...current, ...part }));

  async function send(after: LexiconEntry | null) {
    setBusy(true);
    setError(null);
    const failed = await save(id, stored, after);
    setBusy(false);
    if (failed) setError(failed);
    else onClose(id);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!busy) void send(draft);
  }

  function cancel() {
    if (stored) onClose(id);
    else onDrop(id);
  }

  function onKeyDown(event: KeyboardEvent) {
    // Escape while composing Korean or Chinese closes the input method, not the row.
    if (event.key !== "Escape" || event.nativeEvent.isComposing || busy) return;
    cancel();
  }

  const removeLabel = fill(t.removeFor, { name });
  // A preview rendered before the sound was edited is not a preview of what is in the field.
  const cachedNow = stored && sameSound(stored, draft) ? cached : EMPTY_CACHE;

  return (
    <li className="bg-muted/30">
      <form className={ROW} onSubmit={submit} onKeyDown={onKeyDown}>
        <Checkbox
          checked={draft.confidence === "high"}
          onCheckedChange={(value) => change({ confidence: value === true ? "high" : "check" })}
          aria-label={fill(t.confirmedFor, { name })}
          className="shrink-0"
        />
        <Input
          value={draft.grapheme}
          onChange={(event) => change({ grapheme: event.target.value })}
          placeholder={t.writtenPlaceholder}
          aria-label={t.written}
          title={t.writtenHint}
          className={cn("w-32 shrink-0 scroll-mt-32 sm:w-40", FIELD)}
          autoFocus={!opened.grapheme}
        />
        <div className="flex min-w-0 flex-1 items-center gap-1 lg:w-52 lg:flex-none">
          {/* The slashes are decoration inside the field, not content: the validator rejects a
              rule that contains one. */}
          {ipa ? (
            <div className="border-input focus-within:border-ring dark:bg-input/30 flex h-7 min-w-0 flex-1 items-center gap-0.5 rounded-lg border px-2 text-sm">
              <span aria-hidden className="text-muted-foreground select-none">
                /
              </span>
              <input
                value={draft.ipa ?? ""}
                onChange={(event) => change({ ipa: event.target.value })}
                placeholder={t.ipaPlaceholder}
                aria-label={t.ipa}
                className="placeholder:text-muted-foreground w-full min-w-0 flex-1 scroll-mt-32 bg-transparent outline-none placeholder:italic"
                autoFocus={Boolean(opened.grapheme)}
              />
              <span aria-hidden className="text-muted-foreground select-none">
                /
              </span>
            </div>
          ) : (
            <Input
              value={draft.alias ?? ""}
              onChange={(event) => change({ alias: event.target.value })}
              placeholder={t.respellingPlaceholder}
              aria-label={t.respelling}
              title={t.respellingHint}
              className={cn("min-w-0 flex-1 scroll-mt-32", FIELD)}
              autoFocus={Boolean(opened.grapheme)}
            />
          )}
          {/* Switching clears the other field rather than keeping it, because an entry holding
              both is one ElevenLabs would resolve arbitrarily. */}
          <Button
            type="button"
            size="icon-sm"
            variant={ipa ? "secondary" : "ghost"}
            aria-pressed={ipa}
            title={ipa ? fill(t.writeIpaOnly, { models: PHONEME_MODEL_LIST }) : t.switchToRespelling}
            aria-label={ipa ? t.switchRespelling : t.switchIpa}
            onClick={() =>
              change(ipa ? { ipa: undefined, alias: "" } : { alias: undefined, ipa: "" })
            }
          >
            {/* Struck through while off: a pressed and an unpressed button are only a shade
                apart, which does not tell IPA from a respelling at a glance. */}
            <span className={cn(!ipa && "line-through decoration-2")}>ʒ</span>
          </Button>
        </div>
        <Previews id={id} entry={draft} cached={cachedNow} rendering={rendering} play={play} />
        <Input
          value={draft.note ?? ""}
          onChange={(event) => change({ note: event.target.value || undefined })}
          placeholder={t.notePlaceholder}
          aria-label={t.note}
          title={t.noteHint}
          className={cn("min-w-32 flex-1", FIELD)}
        />
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {stored && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              className="text-destructive"
              title={removeLabel}
              aria-label={removeLabel}
              disabled={busy}
              onClick={() => void send(null)}
            >
              <Trash2 aria-hidden />
            </Button>
          )}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            title={t.cancel}
            aria-label={t.cancel}
            disabled={busy}
            onClick={cancel}
          >
            <X aria-hidden />
          </Button>
          <Button type="submit" size="xs" disabled={busy}>
            {t.save}
          </Button>
          <Lookups name={draft.grapheme} />
        </div>
      </form>
      {error && (
        <p role="alert" className="text-destructive px-3 pb-2 text-sm">
          {error}
        </p>
      )}
    </li>
  );
}

function sameSound(a: LexiconEntry, b: LexiconEntry): boolean {
  return a.grapheme === b.grapheme && a.ipa === b.ipa && a.alias === b.alias;
}

/** Links to the lines that say a name, in each explorer. */
function Lookups({ name }: { name: string }) {
  const t = useUiText().lexicon;
  const place = usePlace();
  return SECTIONS.map(({ letter, what, href }) => {
    // The letter, not three identical glasses: which corpus each one searches is the only
    // thing that tells them apart.
    const glyph = (
      <>
        <Search className="size-3" aria-hidden />
        <span className="text-xs leading-none font-semibold">{letter}</span>
      </>
    );

    // Split rather than one Button with `disabled`, because `disabled` on a Button rendering
    // `asChild` styles an anchor without disabling it.
    if (!name.trim()) {
      return (
        <Button
          key={letter}
          type="button"
          size="xs"
          variant="ghost"
          className="gap-0.5 px-1"
          disabled
          title={t.nameItFirst}
        >
          {glyph}
        </Button>
      );
    }
    const label = fill(t.findThatSay, { what: t[what], name });
    return (
      <Button
        key={letter}
        asChild
        size="xs"
        variant="ghost"
        className="text-muted-foreground gap-0.5 px-1"
        title={label}
      >
        {/* A new tab: another row may be open with something typed in it. */}
        <a href={localeHref(place, href(name))} target="_blank" rel="noreferrer" aria-label={label}>
          {glyph}
        </a>
      </Button>
    );
  });
}

/**
 * Hear an entry, or pay for a fresh take of it. English only: the preview sentences are
 * English's, and the route refuses every other language.
 */
function Previews({
  id,
  entry,
  cached,
  rendering,
  play,
}: {
  id: number;
  entry: LexiconEntry;
  cached: CacheState;
  rendering: PreviewMode | null;
  play: Play;
}) {
  const t = useUiText().lexicon;
  if (useLang() !== BASE_LANG) return null;
  const playable = Boolean(entry.grapheme.trim() && (entry.ipa ?? entry.alias ?? "").trim());

  return (
    <div className="flex shrink-0 items-center">
      {PREVIEW_MODES.map((mode) => {
        const busy = rendering === mode;
        const onDisk = cached[mode];
        return (
          <span key={mode} className="flex items-center">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2 text-xs"
              disabled={!playable || busy}
              title={onDisk ? t.alreadyRendered : mode === "word" ? t.hearAlone : t.hearInLine}
              onClick={() => void play(id, entry, mode)}
            >
              {/* The label stays put while a render is in flight: an ellipsis would resize the
                  button and move the one beside it. The spinner to the right says it works. */}
              {t.modes[mode]}
            </Button>
            {/* Greyed until there is something to replace: re-rolling a take that does not
                exist is just rendering it, which the button to the left already does. */}
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={fill(t.rerollFor, { mode: t.modes[mode], name: entry.grapheme })}
              title={onDisk ? t.rerollHint : t.nothingCached}
              className="text-muted-foreground"
              disabled={!playable || !onDisk || busy}
              onClick={() => void play(id, entry, mode, true)}
            >
              <RefreshCw className={cn(busy && "animate-spin")} aria-hidden />
            </Button>
          </span>
        );
      })}
    </div>
  );
}

/**
 * What fish.audio makes of an entry, which is not always what ElevenLabs does: it reads no
 * IPA outside English, so another language's IPA entries do nothing there until they are
 * given a respelling. Said per row, because the page is otherwise entirely about ElevenLabs.
 */
function FishBadge({ use }: { use: FishUse }) {
  const t = useUiText().lexicon;
  const text = { phoneme: t.fishPhoneme, respelling: t.fishRespelling, unused: t.fishUnused }[use];
  const title = {
    phoneme: t.fishPhonemeTitle,
    respelling: t.fishRespellingTitle,
    unused: t.fishUnusedTitle,
  }[use];
  return (
    <span
      title={title}
      className={cn(
        "text-[11px]",
        use === "unused" ? "text-amber-500" : "text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}
