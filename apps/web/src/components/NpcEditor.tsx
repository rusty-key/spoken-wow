"use client";

/**
 * /npcs: one page of the NPCs on file, with the triage table's speaker controls. The server
 * filters and pages them; this writes the view to the URL.
 */
import { ExternalLinkIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import FilterChip, { type ChipOption } from "@/components/FilterChip";
import { LiteButton, LiteCheckbox, ON_ROW_HOVER, ROW_BUTTON, ROW_LINE } from "@/components/LiteControls";
import { useLang, usePlace } from "@/components/LangProvider";
import { useHistoryMode } from "@/components/useHistoryMode";
import { useSearchBox } from "@/components/useSearchBox";
import { useRosterEdits } from "@/components/RosterEdits";
import SortHeader from "@/components/SortHeader";
import SpeakerCell, { provenanceShort, type SpeakerAnswer } from "@/components/SpeakerCell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUiText } from "@/components/UiTextProvider";
import Pagination from "@/components/Pagination";
import ClientSelect from "@/components/ClientSelect";
import { DEFAULT_CLIENT_FILTER, type ClientFilter } from "@/lib/contributions/client";
import { DEFAULT_GAME, type Game } from "@/lib/game";
import { summaryFromResolution, summaryFromBody } from "@/lib/contributions/speaker";
import { bareDirection } from "@/lib/generation/narration";
import { fill } from "@/lib/site-text/format";
import type { Roster, RosterData } from "@/lib/voices/roster";
import type { NpcSummary } from "@/lib/contributions/triage";
import { langName, localeHref, withLang, type Lang } from "@/lib/lang";
import { cn } from "@/lib/utils";
import { filtersOf, NAME_STATES, nextSort, sortParam, type NameFilter, type NameState, type NpcRow } from "@/lib/npc/list";
import { PROVENANCES, sexOf, type NpcRowKind, type Sex } from "@/lib/npc/npc";
import type { NpcResolution, NpcBodyAnswer } from "@/lib/npc/store";
import type { UiText } from "@/lib/ui-text/en";
import { wowheadEntityUrl } from "@/lib/wowhead";

function key(npcKind: NpcRowKind | null, npcId: number): string {
  return `${npcKind}:${npcId}`;
}

function directionKey(npcKey: string, inLanguage: boolean): string {
  return `${inLanguage ? "lang" : "global"}:${npcKey}`;
}

// ContributionTable's own words for the same five, so a speaker reads the same on both tabs.
const provenanceOptions = (words: UiText["npc"]): ChipOption[] =>
  PROVENANCES.map((option) => ({ value: option, label: words.provenance[option] }));

const PROGRESS_CHIP_OPTIONS = (words: UiText["npc"]): ChipOption[] => [
  { value: "unfinished", label: words.progress.unfinished },
  { value: "doubtful", label: words.progress.doubtful },
  { value: "finished", label: words.progress.finished },
];

/** A voice answer, or a name: the route saves each on its own. */
type Answer = SpeakerAnswer & { npcName?: string };

/**
 * An NPC's name with its Edit. A name from another language, shown while the page's has none, is
 * marked as such and can be kept as the page language's own. Where the page's language has no
 * name yet, the controls show without a hover: that row is the work.
 */
function NameCell({
  rowKey,
  name,
  from,
  readOnly,
  busy,
  onSave,
  onDone,
}: {
  /** Marks the cell's first control, so a finished row can hand focus to the next. */
  rowKey: string;
  name: string | null;
  /** The language `name` is in, where it is not the page's. */
  from: Lang | null;
  readOnly: boolean;
  busy: boolean;
  /** Resolves to why the save was refused, or null when it went through. */
  onSave: (name: string) => Promise<string | null>;
  /** After a save: on to the next row. */
  onDone: () => void;
}) {
  const t = useUiText();
  const words = t.npc;
  const lang = useLang();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    // Back to the Edit that opened the form, or keyboard focus falls to the top of the page.
    if (draft === null && refocus.current) {
      refocus.current = false;
      editButton.current?.focus();
    }
  }, [draft]);
  const tag = from ? (
    <Badge
      variant="outline"
      className="text-muted-foreground cursor-help px-1.5 py-0 text-[0.7rem] leading-5"
      title={fill(words.nameFallback, { lang: langName(lang), from: langName(from) })}
    >
      <span aria-hidden>{langName(from)}</span>
      <span className="sr-only">{fill(words.nameFallbackShort, { lang: langName(lang), from: langName(from) })}</span>
    </Badge>
  ) : null;
  const submit = async (value: string) => {
    setError(null);
    const refused = await onSave(value);
    if (refused !== null) return setError(refused);
    setDraft(null);
    onDone();
  };
  if (draft === null) {
    return (
      <div>
        <div className={ROW_LINE}>
          {name === null ? (
            <span className="text-muted-foreground">{t.dashboard.unnamed}</span>
          ) : (
            <span className={from ? "text-muted-foreground" : undefined}>{name}</span>
          )}
          {tag}
          {readOnly ? null : (
            <>
              <LiteButton
                ref={editButton}
                data-name-row={rowKey}
                className={cn(ROW_BUTTON, name !== null && !from && ON_ROW_HOVER)}
                aria-label={fill(words.editNameOf, { name: name ?? t.dashboard.unnamed })}
                onClick={() => setDraft(name ?? "")}
              >
                {words.edit}
              </LiteButton>
              {from && name ? (
                <LiteButton
                  variant="ghost"
                  className={ROW_BUTTON}
                  disabled={busy}
                  title={fill(words.keepNameTitle, { lang: langName(lang), from: langName(from) })}
                  aria-label={fill(words.keepNameOf, { name, lang: langName(lang) })}
                  onClick={() => void submit(name)}
                >
                  {words.keepName}
                </LiteButton>
              ) : null}
            </>
          )}
        </div>
        {error ? <p className="text-destructive mt-1" role="alert">{error}</p> : null}
      </div>
    );
  }
  const trimmed = draft.trim();
  const close = () => {
    refocus.current = true;
    setDraft(null);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!trimmed || (trimmed === name && !from)) return close();
        // Open until the save lands, so a refused one is still there to fix.
        void submit(trimmed);
      }}
    >
      <div className={cn(ROW_LINE, "w-full")}>
        <input
          aria-label={fill(words.nameIn, { lang: langName(lang) })}
          autoFocus
          maxLength={200}
          value={draft}
          disabled={busy}
          // Sized by the column rather than by itself, so opening it does not push the others.
          size={1}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && close()}
          className="border-input bg-background h-7 min-w-24 flex-1 rounded-md border px-2 disabled:opacity-50"
        />
        {tag}
        <LiteButton type="submit" className={ROW_BUTTON} disabled={busy || !trimmed}>
          {words.save}
        </LiteButton>
        <LiteButton variant="ghost" className={ROW_BUTTON} disabled={busy} onClick={close}>
          {words.cancel}
        </LiteButton>
      </div>
      {error ? <p className="text-destructive mt-1" role="alert">{error}</p> : null}
    </form>
  );
}

/**
 * Where an NPC's lines can be looked up: the explorer and the contributions. The contributions
 * link carries this page's client filter, since the two pages read it the same way.
 */
function lookups(npcId: number, client: ClientFilter, words: UiText["npc"]): { label: string; path: string; where: string }[] {
  const search = `q=${npcId}&filter=npc`;
  const contributed = client === DEFAULT_CLIENT_FILTER ? search : `${search}&client=${client}`;
  return [
    { label: words.lookupQuests, path: `/quests?${search}`, where: words.questsExplorer },
    { label: words.lookupContributions, path: `/contributions/quests?${contributed}`, where: words.questContributions },
  ];
}

const SEX_WORDS: Record<number, string> = { 2: "man", 3: "woman" };

/** An NPC's direction, typed bare; the route stores it bracketed. Without `onSave`, only shown. */
function DirectionCell({
  direction,
  busy,
  label,
  title,
  onSave,
}: {
  direction: string | null;
  busy: boolean;
  label: string;
  title: string;
  /** Resolves to the server's reason when the save was refused, null when it went through. */
  onSave?: (direction: string) => Promise<string | null>;
}) {
  const t = useUiText();
  const words = t.npc;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bare = direction ? bareDirection(direction) : "";
  const shown = bare ? <span>[{bare}]</span> : null;
  if (!onSave) return shown;
  if (draft === null) {
    return (
      <div className={ROW_LINE}>
        {shown}
        <LiteButton className={cn(ROW_BUTTON, ON_ROW_HOVER)} onClick={() => setDraft(bare)} title={title}>
          {bare ? words.edit : words.add}
        </LiteButton>
      </div>
    );
  }
  const trimmed = draft.trim();
  const close = () => {
    setDraft(null);
    setError(null);
  };
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (trimmed === bare) return close();
        // Open until the save lands, so a refused direction is still there to fix.
        const refused = await onSave(trimmed);
        if (refused) setError(refused);
        else close();
      }}
    >
      <div className={ROW_LINE}>
        <input
          aria-label={label}
          autoFocus
          maxLength={200}
          placeholder={words.directionPlaceholder}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && close()}
          className="border-input bg-background h-7 w-44 rounded-md border px-2"
        />
        <LiteButton type="submit" className={ROW_BUTTON} disabled={busy}>
          {trimmed || !bare ? words.directionSave : words.directionClear}
        </LiteButton>
      </div>
      {error ? <p className="text-destructive mt-1" role="alert">{error}</p> : null}
    </form>
  );
}

/** "As a gnome woman": what a body row is labelled with. */
function bodyLabel(answer: NpcBodyAnswer, words: UiText["npc"]): string {
  return fill(words.asBody, { race: answer.race, sex: answer.sex === 2 ? words.man : words.woman });
}

/** A body the admin is adding: a type and a sex, then Add. */
function AddBody({ roster, busy, onAdd }: { roster: Roster; busy: boolean; onAdd: (race: string, sex: Sex) => void }) {
  const words = useUiText().npc;
  const [race, setRace] = useState("");
  const [sex, setSex] = useState<Sex>(2);
  const races = roster.races.filter((type) => !roster.isGenderless(type));
  return (
    <form className={ROW_LINE} onSubmit={(event) => { event.preventDefault(); if (race) onAdd(race, sex); }}>
      <select aria-label={words.bodyType} value={race} onChange={(event) => setRace(event.target.value)}
        className="border-input bg-background h-7 rounded-md border px-1">
        <option value="">{words.addBody}</option>
        {races.map((type) => <option key={type} value={type}>{type}</option>)}
      </select>
      <select aria-label={words.bodySex} value={sex} onChange={(event) => setSex(Number(event.target.value) as Sex)}
        className="border-input bg-background h-7 rounded-md border px-1">
        <option value={2}>{words.man}</option>
        <option value={3}>{words.woman}</option>
      </select>
      <LiteButton type="submit" className={ROW_BUTTON} disabled={busy || !race}>{words.add}</LiteButton>
    </form>
  );
}

/** A creature's split by body: each body's answer with its own Edit and Remove, Split by sex, Add, Unsplit. */
function BodyCells({
  npc,
  bodies,
  roster,
  edits,
  busy,
  onPost,
}: {
  npc: NpcSummary;
  bodies: NpcBodyAnswer[];
  roster: Roster;
  edits: ReturnType<typeof useRosterEdits>;
  busy: boolean;
  /** Absent when read-only. */
  onPost?: (body: Record<string, unknown>) => void;
}) {
  const words = useUiText().npc;
  if (npc.npcKind !== "creature" || !npc.race || sexOf(npc.gender) === null) return null;
  if (!bodies.length && !onPost) return null;
  const add = onPost ? <AddBody roster={roster} busy={busy} onAdd={(race, sex) => onPost({ action: "add", race, sex })} /> : null;
  if (!bodies.length && onPost) {
    return (
      <div className="mt-1 space-y-1">
        <LiteButton className={ROW_BUTTON} disabled={busy} onClick={() => onPost({ action: "split" })}
          title={words.splitTitle}>
          {words.split}
        </LiteButton>
        {add}
      </div>
    );
  }
  return (
    <div className="mt-1 space-y-1 border-l pl-2">
      {bodies.map((answer) => (
        <div key={`${answer.race}:${answer.sex}`} className={ROW_LINE}>
          <span className="text-muted-foreground w-36 shrink-0">{bodyLabel(answer, words)}</span>
          <SpeakerCell
            key={`${answer.provenance}:${answer.flavor}:${answer.doubtful}`}
            npc={summaryFromBody(npc, answer, roster)}
            roster={roster}
            edits={edits}
            readOnly={!onPost}
            busy={busy}
            lockType
            onSave={(next) => onPost?.({ race: answer.race, sex: answer.sex, flavor: next.flavor ?? answer.flavor, doubtful: next.doubtful ?? false })}
          />
          {onPost ? (
            <LiteButton className={ROW_BUTTON} disabled={busy} onClick={() => onPost({ action: "remove", race: answer.race, sex: answer.sex })}
              title={words.removeBodyTitle}>
              {words.remove}
            </LiteButton>
          ) : null}
        </div>
      ))}
      {add}
      {onPost ? (
        <LiteButton className={ROW_BUTTON} disabled={busy} onClick={() => onPost({ action: "unsplit" })}
          title={words.unsplitTitle}>
          {words.unsplit}
        </LiteButton>
      ) : null}
    </div>
  );
}

export default function NpcEditor({
  initial,
  total,
  all,
  page,
  pages,
  unnamed,
  defaultName,
  anyDirection,
  anyLanguageDirection,
  roster: rosterData,
  readOnly,
  renames,
  ownDirections,
  game,
}: {
  initial: NpcRow[];
  /** How many NPCs the view matches, and how many there are. */
  total: number;
  all: number;
  page: number;
  pages: number;
  /** How many NPCs in the client bin are still shown in another language's name. */
  unnamed: number;
  /** The name filter an absent `?name=` means. */
  defaultName: NameFilter;
  anyDirection: boolean;
  anyLanguageDirection: boolean;
  /** The roster, for SpeakerCell's pickers, and grown by their "New" entries. */
  roster: RosterData;
  /** No controls but the names and the language's own directions: who an NPC is is the admin's to answer. */
  readOnly: boolean;
  /** Whether names can be edited, in the page's language: its text maintainers' as well as the admin's. */
  renames: boolean;
  /** Whether the page language's own directions can be set, not only read. */
  ownDirections: boolean;
  game: Game;
}) {
  const lang = useLang();
  const place = usePlace();
  const t = useUiText();
  const words = t.npc;
  const language = langName(lang);
  const languageDirectionLabel = fill(words.languageDirectionLabel, { lang: language });
  const languageDirectionTitle = fill(words.languageDirectionTitle, { lang: language });
  const speakerChips = useMemo(() => provenanceOptions(words), [words]);
  const progressChips = useMemo(() => PROGRESS_CHIP_OPTIONS(words), [words]);
  const edits = useRosterEdits(rosterData);
  const { roster } = edits;
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  // The filters live in the URL, so a reload or a shared link keeps the view, and the server
  // reads them to send the page they ask for.
  const { query, provenance, progress, type, voice, client, name: nameState, sort } = useMemo(
    () => filtersOf((name) => params.get(name), defaultName),
    [params, defaultName],
  );
  const nameChips = NAME_STATES.map((state) => ({ value: state, label: fill(words.nameStates[state], { lang: language }) }));
  // The default name filter narrows the view as much as one picked; a bare URL means nothing else.
  const filtered = nameState !== "all" || params.size > 0;
  /** Writes the name filter, leaving the URL bare at the default. */
  const nameParam = (next: NameFilter) => (next === defaultName ? undefined : next);
  const historyMode = useHistoryMode();
  const [loading, startLoading] = useTransition();
  const setParam = useCallback(
    (name: string, value: string | undefined) => {
      const search = new URLSearchParams(params.toString());
      if (value) search.set(name, value);
      else search.delete(name);
      // A narrower view starts again from its first page: the one it was on may not exist.
      if (name !== "page") search.delete("page");
      const next = search.toString();
      const url = next ? `${pathname}?${next}` : pathname;
      // Only a new page scrolls up: the pager sits under the table, so the next page would
      // open at its last row.
      const scroll = name === "page";
      startLoading(() => {
        if (historyMode(name === "q") === "push") router.push(url, { scroll });
        else router.replace(url, { scroll });
      });
    },
    [historyMode, params, pathname, router],
  );
  const [typed, setTyped] = useSearchBox(query, (next) => setParam("q", next.trim() || undefined));
  /** What this session saved, over the server's rows, keyed by NPC. */
  const [saved, setSaved] = useState<Record<string, NpcSummary>>({});
  /** Each split this session saved, over the server's, keyed by NPC. */
  const [savedBodies, setSavedBodies] = useState<Record<string, NpcBodyAnswer[]>>({});
  /** Each direction this session saved, over the server's, keyed by directionKey. */
  const [savedDirections, setSavedDirections] = useState<Record<string, string | null>>({});
  const directionOf = (npc: NpcRow, inLanguage: boolean) => {
    const dk = directionKey(key(npc.npcKind, npc.npcId), inLanguage);
    return dk in savedDirections ? savedDirections[dk] : inLanguage ? npc.languageDirection : npc.direction;
  };
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Rows ticked for the bulk saves, keyed by NPC. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** A bulk run in flight, for its progress line and to hold every other control still meanwhile. */
  const [bulk, setBulk] = useState<{ doubtful: boolean; done: number; total: number } | null>(null);
  /** What the last bulk run came to, until the next one starts. */
  const [bulkOutcome, setBulkOutcome] = useState<string | null>(null);

  /** One answer, posted and taken into `saved`. Resolves to why it was refused, or null. */
  const post = useCallback(
    async (npc: NpcSummary, answer: Answer): Promise<string | null> => {
      // Every row here came from the npc table, so npcKind is never null and the route's
      // required kind is always the row's own.
      const response = await fetch(withLang(place, "/api/npcs"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...answer, npcKind: npc.npcKind, npcId: npc.npcId }),
      }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as { resolution?: NpcResolution; error?: string } | null;
      if (!response?.ok || !body?.resolution) return body?.error ?? words.failed;
      const resolution = body.resolution;
      setSaved((current) => ({
        ...current,
        [key(npc.npcKind, npc.npcId)]: summaryFromResolution(resolution, roster),
      }));
      return null;
    },
    [place, roster, words.failed],
  );

  /**
   * `post`, holding the row while it runs. A name shows its own refusal under it, so only a voice
   * answer's takes the row's general one.
   */
  const save = useCallback(
    async (npc: NpcSummary, answer: Answer): Promise<string | null> => {
      const k = key(npc.npcKind, npc.npcId);
      const general = answer.npcName === undefined;
      setBusy(k);
      if (general) setFailed(null);
      const refused = await post(npc, answer);
      setBusy(null);
      if (general && refused !== null) setFailed(k);
      return refused;
    },
    [post],
  );

  const postDirection = useCallback(
    async (npc: NpcSummary, direction: string, inLanguage: boolean): Promise<string | null> => {
      const k = key(npc.npcKind, npc.npcId);
      setBusy(k);
      const url = inLanguage ? withLang(place, `/api/npcs/language-direction`) : "/api/npcs/direction";
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ direction, npcKind: npc.npcKind, npcId: npc.npcId }),
      }).catch(() => null);
      setBusy(null);
      const saved = (await response?.json().catch(() => null)) as { direction?: string | null; error?: string } | null;
      if (!response?.ok) return saved?.error ?? words.failed;
      setSavedDirections((current) => ({ ...current, [directionKey(k, inLanguage)]: saved?.direction ?? null }));
      return null;
    },
    [place, words.failed],
  );

  const postBody = useCallback(async (npc: NpcSummary, body: Record<string, unknown>) => {
    const k = key(npc.npcKind, npc.npcId);
    setBusy(k);
    setFailed(null);
    const response = await fetch("/api/npcs/body", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, npcKind: npc.npcKind, npcId: npc.npcId }),
    }).catch(() => null);
    setBusy(null);
    if (!response?.ok) {
      setFailed(k);
      return;
    }
    const { bodies } = (await response.json()) as { bodies: NpcBodyAnswer[] };
    setSavedBodies((current) => ({ ...current, [k]: bodies }));
  }, []);

  /**
   * Each ticked NPC's answer as it stands, saved as the moderator's own -- a guess taken as
   * right, or a doubt settled or raised. Only `doubtful` is sent: the route keeps race, gender
   * and flavor for a key left off the POST, so nothing on the row is retyped. One at a time,
   * as the triage table's bulk accept is, so a failure is attributable to its row.
   */
  const saveMany = useCallback(
    async (npcs: NpcSummary[], doubtful: boolean) => {
      setBulkOutcome(null);
      setBulk({ doubtful, done: 0, total: npcs.length });
      const refused: string[] = [];
      for (const [index, npc] of npcs.entries()) {
        if ((await post(npc, { doubtful })) !== null) refused.push(key(npc.npcKind, npc.npcId));
        setBulk({ doubtful, done: index + 1, total: npcs.length });
      }
      setBulk(null);
      // The failed rows stay ticked, so pressing the same button again is the whole retry.
      setSelected(new Set(refused));
      setBulkOutcome(
        fill(words.savedOf, { saved: npcs.length - refused.length, all: npcs.length }) +
          (doubtful ? words.asDoubtful : "") +
          (refused.length > 0 ? fill(words.failedLeft, { n: refused.length }) : "."),
      );
    },
    [post, words],
  );

  // A row keeps its place after a save even where the answer no longer matches the view, so it
  // does not vanish under the pointer; the next page the server sends leaves it out.
  const shown = useMemo(() => initial.map((npc) => ({ ...npc, ...saved[key(npc.npcKind, npc.npcId)] })), [initial, saved]);
  const typeOptions = useMemo(() => roster.races.map((race) => ({ value: race, label: race })), [roster]);
  const voiceOptions = useMemo(() => roster.voiceNames.map((name) => ({ value: name, label: name })), [roster]);

  // Only rows still on screen count, as in the triage table: a ticked row a filter now hides
  // must not be saved by a button that no longer shows it.
  const selectedRows = shown.filter((npc) => selected.has(key(npc.npcKind, npc.npcId)));
  // A bulk save keeps each row's own answer, so a row without a race and gender has nothing to
  // keep -- saving it would file "this NPC has no race" as a decision nobody made.
  // A genderless type is a whole answer without one.
  const savable = selectedRows.filter((npc) => npc.race && (npc.gender || roster.isGenderless(npc.race)));
  const allTicked = shown.length > 0 && selectedRows.length === shown.length;
  // Read-only, the global direction is a column of blanks unless some NPC has one.
  const globalDirections = !readOnly || anyDirection;
  const languageDirections = ownDirections || anyLanguageDirection;
  /**
   * After a name is saved, on to the next row's, so a run of names needs no pointer. A tick
   * later, as the saved row remounts first.
   */
  const focusNameAfter = (index: number) =>
    setTimeout(() => {
      const next = shown[index + 1];
      if (!next) return;
      document.querySelector<HTMLElement>(`[data-name-row="${CSS.escape(key(next.npcKind, next.npcId))}"]`)?.focus();
    });
  const toggle = (k: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(k);
      else next.delete(k);
      return next;
    });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          type="search"
          placeholder={words.searchPlaceholder}
          aria-label={words.searchPlaceholder}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="h-8 w-full text-sm sm:max-w-xs"
        />
        <FilterChip
          label={words.speaker}
          value={provenance}
          options={speakerChips}
          onChange={(next) => setParam("speaker", next)}
        />
        <FilterChip
          label={words.progressLabel}
          value={progress}
          options={progressChips}
          onChange={(next) => setParam("progress", next)}
        />
        <FilterChip label={words.type} value={type} options={typeOptions} onChange={(next) => setParam("type", next)} />
        <FilterChip label={words.voice} value={voice} options={voiceOptions} onChange={(next) => setParam("voice", next)} />
        {renames ? (
          <FilterChip
            label={words.nameFilter}
            value={nameState === "all" ? undefined : nameState}
            options={nameChips}
            // With a default in force, clearing has to say "all", or the default comes back.
            onChange={(next) => setParam("name", nameParam((next as NameState | undefined) ?? "all"))}
          />
        ) : null}
        <span className="text-muted-foreground text-xs" role="status">
          {fill(words.shownOf, { n: total, all })}
          {renames ? ` · ${fill(words.namesLeft, { n: unnamed, lang: language })}` : null}
        </span>
        {game === DEFAULT_GAME ? (
          <ClientSelect
            value={client}
            onChange={(next) => setParam("client", next === DEFAULT_CLIENT_FILTER ? undefined : next)}
          />
        ) : null}
      </div>

      {total > 0 && !readOnly ? (
        <div className="mb-3 flex min-h-8 flex-wrap items-center gap-2 text-xs" role="status">
          {bulk ? (
            <span className="text-muted-foreground">
              {fill(bulk.doubtful ? words.savingDoubtful : words.saving, {
                done: bulk.done,
                total: bulk.total,
              })}
            </span>
          ) : (
            <>
              {selectedRows.length > 0 ? (
                <>
                  <span className="text-muted-foreground">{fill(words.selected, { n: selectedRows.length })}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={savable.length === 0}
                    onClick={() => void saveMany(savable, false)}
                  >
                    {fill(words.saveCount, { n: savable.length })}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={savable.length === 0}
                    onClick={() => void saveMany(savable, true)}
                  >
                    {fill(words.saveDoubtfulCount, { n: savable.length })}
                  </Button>
                  {savable.length < selectedRows.length ? (
                    <span className="text-muted-foreground">
                      {fill(words.skipped, { n: selectedRows.length - savable.length })}
                    </span>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                    {words.clear}
                  </Button>
                </>
              ) : (
                <span className="text-muted-foreground">{words.tickRows}</span>
              )}
              {bulkOutcome ? <span className="text-muted-foreground ml-2">{bulkOutcome}</span> : null}
            </>
          )}
        </div>
      ) : null}

      {total === 0 ? (
        <div className="text-muted-foreground flex items-center gap-3 text-sm">
          <p>{filtered ? words.nothingMatches : words.nothing}</p>
          {filtered ? (
            <LiteButton
              className={ROW_BUTTON}
              onClick={() =>
                startLoading(() => {
                  const name = nameParam("all");
                  router.push(name ? `${pathname}?name=${name}` : pathname, { scroll: false });
                })
              }
            >
              {words.clearFilters}
            </LiteButton>
          ) : null}
        </div>
      ) : (
        <>
        <p className="text-muted-foreground mb-2 text-xs">
          {PROVENANCES.map((option) => `${provenanceShort(option)} ${words.provenance[option]}`).join(" · ")}
        </p>
        {/* Its own scroller, so a narrow window scrolls the table and not the page around it. */}
        <div className="overflow-x-auto">
        <table
          aria-busy={loading}
          className={cn("w-fit border-separate border-spacing-0 text-sm transition-opacity", loading && "opacity-60")}
        >
          <thead className="text-muted-foreground text-left align-top text-xs">
            <tr>
              {readOnly ? null : (
                <th className="border-b py-2 pr-2 font-normal">
                  <LiteCheckbox
                    aria-label={words.selectAll}
                    checked={allTicked}
                    ref={(box) => {
                      if (box) box.indeterminate = !allTicked && selectedRows.length > 0;
                    }}
                    disabled={bulk !== null}
                    onChange={(event) =>
                      setSelected(event.target.checked ? new Set(shown.map((npc) => key(npc.npcKind, npc.npcId))) : new Set())
                    }
                  />
                </th>
              )}
              <SortHeader column="id" sort={sort} onSort={(column) => setParam("sort", sortParam(nextSort(sort, column)))}>
                {words.columnId}
              </SortHeader>
              <SortHeader column="name" sort={sort} onSort={(column) => setParam("sort", sortParam(nextSort(sort, column)))}>
                {words.columnName}
              </SortHeader>
              <th className="border-b py-2 pr-3 font-normal">{words.columnSpeaker}</th>
              {globalDirections ? <th className="border-b py-2 pr-3 font-normal">{words.columnDirection}</th> : null}
              {languageDirections ? (
                <th className="border-b py-2 pr-3 font-normal">{fill(words.columnLanguageDirection, { lang: language })}</th>
              ) : null}
              <th className="border-b py-2 text-right font-normal">{words.columnLines}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((npc, index) => {
              const k = key(npc.npcKind, npc.npcId);
              return (
                <tr key={k} className="group/row hover:bg-muted/30 align-top [&>td]:border-b [&>td]:py-1.5 [&>td]:leading-5">
                  {readOnly ? null : (
                    <td className="pr-2">
                      <LiteCheckbox
                        aria-label={fill(words.selectFor, { id: npc.npcId })}
                        checked={selected.has(k)}
                        disabled={bulk !== null}
                        onChange={(event) => toggle(k, event.target.checked)}
                      />
                    </td>
                  )}
                  <td className="pr-3 text-xs whitespace-nowrap">
                    {/* As tall as a row of buttons, so top-aligned cells share a first line. */}
                    <div className={ROW_LINE}>
                    <span className="font-mono">{npc.npcId}</span>
                    {npc.npcKind === "gameobject" ? (
                      <span className="text-muted-foreground">{words.object}</span>
                    ) : null}
                    <a
                      href={wowheadEntityUrl(lang, npc.npcKind ?? "creature", npc.npcId)}
                      target="_blank"
                      rel="noreferrer"
                      title={words.wowhead}
                      aria-label={words.wowhead}
                      className="text-muted-foreground hover:text-foreground inline-flex p-1"
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                    </div>
                  </td>
                  <td className="pr-3 text-xs">
                    <NameCell
                      key={`${npc.npcName ?? ""}:${npc.npcNameLang ?? ""}`}
                      rowKey={k}
                      name={npc.npcName}
                      from={npc.nameState === "other" ? (npc.npcNameLang as Lang) : null}
                      readOnly={!renames}
                      busy={busy === k || bulk !== null}
                      onSave={(npcName) => save(npc, { npcName })}
                      onDone={() => focusNameAfter(index)}
                    />
                  </td>
                  <td className="pr-3 text-xs">
                    <SpeakerCell
                      // Remount on a save, so the form's own state starts from the new answer.
                      key={`${npc.provenance}:${npc.race}:${npc.gender}:${npc.flavor}:${npc.doubtful}`}
                      npc={npc}
                      roster={roster}
                      edits={edits}
                      readOnly={readOnly}
                      busy={busy === k || bulk !== null}
                      revealOnRowHover
                      onSave={(answer) => void save(npc, answer)}
                    />
                    <BodyCells
                      npc={npc}
                      bodies={savedBodies[k] ?? npc.bodies}
                      roster={roster}
                      edits={edits}
                      busy={busy === k || bulk !== null}
                      onPost={readOnly ? undefined : (body) => void postBody(npc, body)}
                    />
                    {failed === k ? (
                      <p className="text-destructive mt-1" role="alert">{words.failed}</p>
                    ) : null}
                  </td>
                  {globalDirections ? (
                    <td className="pr-3 text-xs">
                      <DirectionCell
                        direction={directionOf(npc, false)}
                        busy={busy === k || bulk !== null}
                        label={words.directionLabel}
                        title={words.directionAdd}
                        onSave={readOnly ? undefined : (direction) => postDirection(npc, direction, false)}
                      />
                    </td>
                  ) : null}
                  {languageDirections ? (
                    <td className="pr-3 text-xs">
                      <DirectionCell
                        direction={directionOf(npc, true)}
                        busy={busy === k || bulk !== null}
                        label={languageDirectionLabel}
                        title={languageDirectionTitle}
                        onSave={ownDirections ? (direction) => postDirection(npc, direction, true) : undefined}
                      />
                    </td>
                  ) : null}
                  <td className="whitespace-nowrap">
                    <div className={cn(ROW_LINE, "justify-end")}>
                    {lookups(npc.npcId, client, words).map(({ label, path, where }) => (
                      <a
                        key={label}
                        href={localeHref(place, path)}
                        title={fill(words.findLines, { where })}
                        aria-label={fill(words.findIn, { name: npc.npcName ?? npc.npcId, where })}
                        className="text-muted-foreground hover:text-foreground p-1 text-xs hover:underline"
                      >
                        {label}
                      </a>
                    ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
        </>
      )}
      <Pagination page={page} pageCount={pages} onPage={(next) => setParam("page", next > 1 ? String(next) : undefined)} />
    </>
  );
}
