"use client";

/**
 * The sorting queue: one line with open reports at a time, everything needed to decide on
 * it, and the three answers pinned under the thumb. A report filed without a line picked shows
 * every line its address means.
 *
 * Walks the list the server sorted without navigating, so answering a card costs one
 * request and no page load, and the next card's line is fetched while this one is read.
 */
import { ArrowLeft, Pause, Pencil, Play, RefreshCw, Speech, Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { ACCEPT_TONE, LiteButton, REJECT_TONE } from "@/components/LiteControls";
import Link from "@/components/LocaleLink";
import OverrideDialog from "@/components/OverrideDialog";
import QuestTextDialog from "@/components/QuestTextDialog";
import OutdatedNote from "@/components/OutdatedNote";
import LineHeading from "@/components/reports/LineHeading";
import QuestsPlayer from "@/components/Player";
import TakeSelector from "@/components/TakeSelector";
import { PageTextDialog } from "@/components/readables/PageTextDialog";
import { Player as ReadablesPlayer } from "@/components/readables/Player";
import InfillLink from "@/components/reports/InfillLink";
import { ReportContextNote } from "@/components/reports/ReportContextFacts";
import ReportContribution from "@/components/reports/ReportContribution";
import type { PackVersions } from "@/lib/reports/context";
import { Button } from "@/components/ui/button";
import { LoreDialog } from "@/components/places/LoreDialog";
import { Player as PlacesPlayer } from "@/components/places/Player";
import type { ResultLine as BookLine } from "@/lib/readables/search";
import { isTypingTarget } from "@/lib/keyboard";
import { withLang, type Lang, type Place } from "@/lib/lang";
import { explorerHref } from "@/lib/links";
import { resolveReport } from "@/lib/reports/client";
import { detailOf, fileOf, regenerateLine, searchPath, type SourceLine } from "@/lib/reports/detail";
import { CATEGORY_COLUMN, SOURCE_LABELS, type Report, type Status } from "@/lib/reports/reports";
import type { ReportGroup } from "@/lib/reports/rows";
import type { ResultLine as QuestLine } from "@/lib/search";
import type { LineSource } from "@/lib/sections";
import { cn, endsSelection } from "@/lib/utils";
import type { ResultLine as ZoneLine } from "@/lib/places/search";
import type { ResultLine as BossLine } from "@/lib/bosses/search";
import { fill } from "@/lib/site-text/format";
import { placesSection } from "@/components/places/sections";
import { bossesSection } from "@/components/bosses/sections";

/** Enough to read a typical complaint whole without pushing the actions off a phone screen. */
const PREVIEW = 3;
/** Longer than this and the line's text is clamped until the card is expanded. */
const LONG_TEXT = 280;

type Answer = Exclude<Status, "open"> | "skip";
type Busy = Answer | "regenerate" | null;
/** Which text is open for editing: the original every team voices, or what this team says instead. */
type Editing = "original" | "override";

/** The completion row, left to right, with each answer's key. */
const ANSWERS: { answer: Answer; word: keyof ReturnType<typeof useUiText>["reports"]["answers"]; key: string; tone?: string }[] = [
  { answer: "fixed", word: "fixed", key: "f", tone: ACCEPT_TONE },
  { answer: "not_an_issue", word: "notAnIssue", key: "n", tone: REJECT_TONE },
  { answer: "minor", word: "minor", key: "m" },
  { answer: "skip", word: "skip", key: "s" },
];

/** A line not fetched yet is absent; null is a line the corpus no longer has. */
type Looked = SourceLine | null | "error";

function ago(at: string): string {
  const minutes = Math.round((Date.now() - Date.parse(at)) / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 1)}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** Resolving a report already resolved is allowed, which is what lets Previous change an answer. */
async function failedToSet(place: Place, reports: Report[], status: Status): Promise<number> {
  const results = await Promise.all(reports.map((report) => resolveReport(place, report.id, status)));
  return results.filter((report) => report === null).length;
}

export default function SortQueue({
  source,
  groups: initial,
  canRegenerate,
  canEditText,
  canOverride,
  canContribute,
  showNpcPage,
  latestPacks,
  addressLines,
}: {
  source: LineSource;
  /** The queue as the server sorted it, open reports only, skipped lines already left out. */
  groups: ReportGroup[];
  /** By group key, every line the address of a group with no line picked means. */
  addressLines: Record<string, string[]>;
  canRegenerate: boolean;
  /** Whether the viewer may rewrite the original text here. */
  canEditText: boolean;
  /** Whether the viewer may write their team's override of a quest line. False in the other sections. */
  canOverride: boolean;
  /** Whether a report's text from the game can be accepted as the line's (ReportContribution). */
  canContribute: boolean;
  /** Whether the speaker's name opens the NPC page. See LineHeading. */
  showNpcPage: boolean;
  /** The section's released pack versions by language, to flag a report heard on an old pack. */
  latestPacks: PackVersions;
}) {
  const t = useUiText();
  const lang = useLang();
  const place = usePlace();
  // No facets: the card shows one line, with nothing to narrow.
  const places = placesSection([], t.sectionLabels.places);
  const bosses = bossesSection([], t.sectionLabels.bosses);
  // Held from the first render: a refresh while sorting brings back a list without the lines
  // already answered, and the position would then point past the card on screen.
  const [groups] = useState(initial);
  const [index, setIndex] = useState(0);
  /** What was answered on each card this visit, by position, so Previous can show and change it. */
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [lines, setLines] = useState<Record<string, Looked>>({});
  /** Takes written here, so the player plays the new one rather than the browser's cache. */
  const [versions, setVersions] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  /** On one line's card, or on the whole card when `lineId` is null. */
  const [notice, setNotice] = useState<{ lineId: string | null; text: string } | null>(null);
  /** The line a regeneration was asked for, which another card may be picked away from. */
  const [regenerating, setRegenerating] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  /** Everything on the card unclamped: the line's whole text and every report in full. */
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  /** Lines asked for, so a re-render while one is in flight does not ask again. */
  const requested = useRef(new Set<string>());
  /** Set by a regeneration: play the new take as soon as its line is back. */
  const playWhenReady = useRef(false);

  const group = groups[index] as ReportGroup | undefined;
  const ids = group ? lineIdsOf(group, addressLines) : [];
  /** Which of the card's lines the keys, the player and the editor act on. */
  const [picked, setPicked] = useState(0);
  const lineId = ids[picked] ?? null;
  const { line, version, detail, hasText, canRegenerateLine } = viewOf(lineId);
  /** The picked line as of the latest render, for a regeneration finishing after a pick. */
  const pickedId = useRef(lineId);
  useEffect(() => {
    pickedId.current = lineId;
  });
  const answer = answers[index];

  function viewOf(id: string | null): View {
    const looked = id === null ? undefined : lines[id];
    const line = looked && looked !== "error" ? looked : null;
    // The take this session made or restored, else the live one: either way a cache buster,
    // since a new take keeps its path and the browser would replay the one it replaced.
    const version = line ? (versions[id!] ?? line.take?.version) : undefined;
    const detail = line ? detailOf(place, source, line, version) : null;
    return {
      looked,
      line,
      version,
      detail,
      // A quest line's first text in the language comes from a contribution.
      hasText: line !== null && !(source === "quests" && (line as QuestLine).missing?.text),
      // An unwritten boss has nothing to voice, and the server would refuse it.
      canRegenerateLine: canRegenerate && line !== null && detail?.text !== null,
    };
  }

  const load = useCallback(
    async (id: string) => {
      requested.current.add(id);
      const response = await fetch(searchPath(place, source, id)).catch(() => null);
      const body = response?.ok
        ? ((await response.json().catch(() => null)) as { lines?: SourceLine[] } | null)
        : null;
      setLines((current) => ({ ...current, [id]: body ? (body.lines?.[0] ?? null) : "error" }));
    },
    [source, lang],
  );

  useEffect(() => {
    for (const next of groups.slice(index, index + 2)) {
      for (const id of lineIdsOf(next, addressLines)) if (!requested.current.has(id)) void load(id);
    }
  }, [groups, addressLines, index, load]);

  useEffect(() => {
    if (!playWhenReady.current || !detail?.audioSrc) return;
    playWhenReady.current = false;
    void audio.current?.play().catch(() => {});
  }, [detail?.audioSrc]);

  function goTo(next: number) {
    audio.current?.pause();
    playWhenReady.current = false;
    setIndex(next);
    setPicked(0);
    setError(null);
    setNotice(null);
    setEditing(null);
    setExpanded(false);
    setPlaying(false);
  }

  async function give(next: Answer) {
    if (!group || busy) return;
    if (answer === next) return goTo(index + 1);
    setBusy(next);
    setError(null);
    const problem = next === "skip" ? await skip(group) : await resolve(group, next);
    setBusy(null);
    if (problem) return setError(problem);
    setAnswers((current) => ({ ...current, [index]: next }));
    goTo(index + 1);
  }

  async function resolve(current: ReportGroup, status: Exclude<Status, "open">): Promise<string | null> {
    const failed = await failedToSet(place, current.reports, status);
    return failed ? fill(t.reports.didntSave, { failed, total: current.reports.length }) : null;
  }

  async function skip(current: ReportGroup): Promise<string | null> {
    // A line answered earlier is reopened first: only open reports can be skipped, and a
    // skipped line is one still waiting for somebody.
    if (answer && (await failedToSet(place, current.reports, "open"))) return t.reports.reopenFailed;
    const response = await fetch(withLang(place, "/api/reports/skip"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ids: current.reports.map((report) => report.id) }),
    }).catch(() => null);
    return response?.ok ? null : t.reports.skipFailed;
  }

  async function regenerate(lineId: string) {
    if (busy) return;
    setBusy("regenerate");
    setRegenerating(lineId);
    setError(null);
    setNotice(null);
    const result = await regenerateLine(place, source, lineId);
    setBusy(null);
    setRegenerating(null);
    if ("error" in result) return setError(fill(t.reports.regenerateFailed, { error: result.error }));

    setVersions((current) => ({ ...current, [lineId]: result.version }));
    setNotice({ lineId, text: t.reports.takeSaved });
    if (pickedId.current === lineId) playWhenReady.current = true;
    // Refetched rather than patched: a line that had no take until now only gains its audio
    // path from the search.
    void load(lineId);
  }

  function playLine(at: number) {
    setPicked(at);
    if (viewOf(ids[at] ?? null).detail?.audioSrc === detail?.audioSrc) return togglePlay();
    audio.current?.pause();
    playWhenReady.current = true;
  }

  function togglePlay() {
    const element = audio.current;
    if (!element || !detail?.audioSrc) return;
    if (element.paused) void element.play().catch(() => {});
    else element.pause();
  }

  function edit(what: Editing) {
    if (hasText && !busy && (what === "original" ? canEditText : canOverride)) setEditing(what);
  }

  function previous() {
    if (index > 0 && !busy) goTo(index - 1);
  }

  const keys: Record<string, () => void> = {
    " ": togglePlay,
    e: () => edit(canEditText ? "original" : "override"),
    o: () => edit("override"),
    r: () => canRegenerateLine && void regenerate(lineId!),
    x: () => setExpanded((current) => !current),
    p: previous,
    ...Object.fromEntries(ANSWERS.map((each) => [each.key, () => void give(each.answer)])),
  };
  // Read through a ref so the listener, added once, always calls this render's handlers.
  const keysRef = useRef(keys);
  keysRef.current = keys;

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      // A dialog is portalled outside the focused element's tree, so it is checked for here too.
      if (document.querySelector('[role="dialog"]')) return;
      const act = keysRef.current[event.key];
      if (!act) return;
      if (event.key === " ") event.preventDefault();
      act();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const previousButton = (
    <Button
      variant="ghost"
      size="sm"
      onClick={previous}
      disabled={index === 0 || busy !== null}
      title={t.reports.goBack}
    >
      <Undo2 />
      {t.reports.previous}
      <Hint>[P]</Hint>
    </Button>
  );

  if (!group) {
    return (
      <main className="mx-auto flex max-w-xl flex-col items-center px-4 pt-16 pb-24 text-center">
        <p className="text-2xl font-semibold">{t.reports.allSorted}</p>
        <p className="text-muted-foreground mt-2 text-sm">
          {t.reports.allSortedLede}
        </p>
        <div className="mt-6 flex items-center gap-4 text-sm">
          {index > 0 ? previousButton : null}
          <Link href="/reports/sort" className="underline underline-offset-2">
            {t.reports.backToSections}
          </Link>
        </div>
      </main>
    );
  }

  const total = groups.length;
  const reports = expanded ? group.reports : group.reports.slice(0, PREVIEW);
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 px-4 pt-4 pb-56">
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Link href="/reports/sort" aria-label={t.reports.backToSections} className="hover:bg-muted -ml-2 rounded-md p-2">
            <ArrowLeft className="size-5" />
          </Link>
          <span className="flex-1 font-medium">{SOURCE_LABELS[source]}</span>
          {previousButton}
          <span className="text-muted-foreground text-sm tabular-nums">
            {index + 1} / {total}
          </span>
        </div>
        <div className="bg-muted h-1 overflow-hidden rounded-full">
          <div className="bg-primary-ink h-full transition-[width]" style={{ width: `${(index / total) * 100}%` }} />
        </div>
      </header>

      {answer ? (
        <p className="bg-muted rounded-lg px-3 py-2 text-sm">
          {t.reports.answered}{" "}
          <span className="font-medium">
            {t.reports.answers[
              answer === "fixed"
                ? "fixed"
                : answer === "not_an_issue"
                  ? "notAnIssue"
                  : answer === "minor"
                    ? "minor"
                    : "skipped"
            ]}
          </span>
          . {t.reports.pickAnother}
        </p>
      ) : null}

      {ids.length === 0 ? (
        <section className="bg-card flex flex-col gap-2 rounded-xl border p-4">
          <p className="font-medium">
            {group.reports[0].target ? t.reports.noLinePicked : t.reports.aboutProject}
          </p>
          {group.reports[0].target ? (
            <p className="text-muted-foreground font-mono text-xs break-all">{group.reports[0].target}</p>
          ) : null}
        </section>
      ) : null}
      {!group.reports[0].lineId && ids.length > 0 ? (
        <p className="text-muted-foreground text-sm">
          {t.reports.filedWithout.split("{target}")[0]}
          <span className="font-mono">{group.reports[0].target}</span>
          {t.reports.filedWithout.split("{target}")[1]}{" "}
          {ids.length === 1
            ? t.reports.oneLineAnswers
            : fill(t.reports.allLinesAnswer, { n: ids.length })}
        </p>
      ) : null}
      {ids.map((id, at) => (
          <LineCard
            key={id}
            source={source}
            lineId={id}
            view={viewOf(id)}
            picked={at === picked}
            ringed={ids.length > 1 && at === picked}
            playing={playing}
            busy={busy}
            regenerating={regenerating === id}
            notice={notice?.lineId === id ? notice.text : null}
            expanded={expanded}
            onExpand={() => setExpanded(!expanded)}
            showNpcPage={showNpcPage}
            canRegenerate={canRegenerate}
            onPlay={() => playLine(at)}
            canEditText={canEditText}
            canOverride={canOverride}
            onEdit={(what) => {
              setPicked(at);
              setEditing(what);
            }}
            onRegenerate={() => {
              setPicked(at);
              void regenerate(id);
            }}
            onRetry={() => void load(id)}
            onRestored={(restored) => {
              setVersions((current) => ({ ...current, [id]: restored }));
              void load(id);
            }}
          />
      ))}

      {notice && notice.lineId === null ? <p className="text-xs text-emerald-500">{notice.text}</p> : null}

      <section className="flex flex-col gap-2">
        <p className="text-sm font-medium">
          {group.reports.length} {group.reports.length === 1 ? "report" : "reports"}
        </p>
        {reports.map((report) => (
          <ReportPreview
            key={report.id}
            report={report}
            expanded={expanded}
            latestPacks={latestPacks}
            canContribute={canContribute}
            onFixed={() => {
              // The accept rewrote a line's text, not its take: it is voiced again only on Regenerate.
              // Which line is the server's choice, so the notice and the reload are the card's.
              setNotice({ lineId: null, text: t.reports.textUpdated });
              for (const id of ids) void load(id);
            }}
          />
        ))}
        {!expanded && group.reports.length > PREVIEW ? (
          <button
            type="button"
            className="text-muted-foreground self-start text-sm underline underline-offset-2"
            onClick={() => setExpanded(true)}
          >
            {group.reports.length - PREVIEW} more
          </button>
        ) : null}
      </section>

      {error ? <p className="text-destructive text-sm">{error}</p> : null}

      {/* Media events reach React handlers on ancestors, so the Play button mirrors the
          player's element from here without a listener of its own. */}
      <nav
        className="bg-background/95 fixed inset-x-0 bottom-0 z-20 backdrop-blur"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      >
        {/* The explorers' transport, for scrubbing through the line and downloading it. */}
        <SourcePlayer source={source} line={detail?.audioSrc ? line : null} version={version} audio={audio} />
        <div className="mx-auto grid max-w-xl grid-cols-3 gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {ANSWERS.map((each) => (
            <LiteButton
              key={each.answer}
              className={cn(
                "h-12 justify-center gap-1.5 text-sm",
                each.tone,
                answer === each.answer && "ring-foreground/60 ring-2",
              )}
              disabled={busy !== null}
              onClick={() => void give(each.answer)}
            >
              {busy === each.answer ? t.reports.answers.saving : t.reports.answers[each.word]}
              <Hint>[{each.key.toUpperCase()}]</Hint>
            </LiteButton>
          ))}
        </div>
      </nav>

      {editing && line && lineId ? (
        <EditDialog
          source={source}
          line={line}
          what={editing}
          onClose={() => setEditing(null)}
          onSaved={() => void load(lineId)}
        />
      ) : null}
    </main>
  );
}

function SourcePlayer({
  source,
  line,
  version,
  audio,
}: {
  source: LineSource;
  line: SourceLine | null;
  version: number | undefined;
  audio: React.RefObject<HTMLAudioElement | null>;
}) {
  const words = useUiText().sectionLabels;
  // No facets: the card shows one line, with nothing to narrow.
  const places = placesSection([], words.places);
  const bosses = bossesSection([], words.bosses);
  if (source === "quests") return <QuestsPlayer ref={audio} line={line as QuestLine | null} version={version} />;
  if (source === "places") {
    return <PlacesPlayer section={places} audioRef={audio} line={line as ZoneLine | null} version={version} />;
  }
  if (source === "bosses") {
    return <PlacesPlayer section={bosses} audioRef={audio} line={line as BossLine | null} version={version} />;
  }
  return <ReadablesPlayer audioRef={audio} line={line as BookLine | null} version={version} />;
}

function EditDialog({
  source,
  line,
  what,
  onClose,
  onSaved,
}: {
  source: LineSource;
  line: SourceLine;
  what: Editing;
  onClose: () => void;
  onSaved: () => void;
}) {
  const words = useUiText().sectionLabels;
  if (source === "places") {
    return (
      <LoreDialog
        section={placesSection([], words.places)}
        line={line as ZoneLine}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  }
  if (source === "bosses") {
    return (
      <LoreDialog
        section={bossesSection([], words.bosses)}
        line={line as BossLine}
        onClose={onClose}
        onSaved={onSaved}
      />
    );
  }
  if (source === "readables") return <PageTextDialog line={line as BookLine} onClose={onClose} onSaved={onSaved} />;
  const done = () => {
    onClose();
    onSaved();
  };
  if (what === "original") return <QuestTextDialog line={line as QuestLine} onSaved={done} onCancel={onClose} />;
  return (
    <OverrideDialog
      line={line as QuestLine}
      onSaved={done}
      // A `$G` text went to the moment's lines; this one's text changed with them.
      onRewritten={done}
      onCancel={onClose}
    />
  );
}

function LineCard({
  source,
  lineId,
  view: { looked, line, version, detail, hasText, canRegenerateLine },
  picked,
  ringed,
  playing,
  busy,
  regenerating,
  notice,
  expanded,
  onExpand,
  showNpcPage,
  canRegenerate,
  canEditText,
  canOverride,
  onPlay,
  onEdit,
  onRegenerate,
  onRetry,
  onRestored,
}: {
  source: LineSource;
  lineId: string;
  view: View;
  /** The line the keys, the player and the editor act on. */
  picked: boolean;
  /** Shows which line is picked when the card holds several. */
  ringed: boolean;
  playing: boolean;
  busy: Busy;
  regenerating: boolean;
  notice: string | null;
  expanded: boolean;
  onExpand: () => void;
  showNpcPage: boolean;
  canRegenerate: boolean;
  canEditText: boolean;
  canOverride: boolean;
  onPlay: () => void;
  onEdit: (what: Editing) => void;
  onRegenerate: () => void;
  onRetry: () => void;
  onRestored: (version: number) => void;
}) {
  const t = useUiText();
  const text = detail?.text ?? "";
  const unwritten = detail !== null && detail.text === null;
  // Somebody who may do neither still sees Edit, disabled, as they see Regenerate.
  const showEdit = canEditText || !canOverride;

  return (
    <section className={cn("bg-card flex flex-col gap-2 rounded-xl border p-4", ringed && "ring-foreground/40 ring-2")}>
      {looked === undefined ? (
        <p className="text-muted-foreground text-sm">{t.reports.lookingUp}</p>
      ) : looked === "error" ? (
        <p className="text-sm">
          {t.reports.couldntLoadLine}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onRetry}>
            {t.reports.retry}
          </button>
        </p>
      ) : line === null || detail === null ? (
        <p className="text-muted-foreground text-sm">
          No line in the corpus carries <span className="font-mono">{lineId}</span> any more.
        </p>
      ) : (
        <>
          <div className="flex flex-col">
            <LineHeading detail={detail} showNpcPage={showNpcPage} className="leading-snug" asideClassName="mt-0.5" />
          </div>
          {/* The text is the expand control, as each report below is: [X] does the same from
              the keyboard. */}
          {unwritten ? (
            <p className="text-muted-foreground text-sm italic">{t.reports.noStory}</p>
          ) : (
            <p
              className={cn(
                "cursor-pointer text-sm whitespace-pre-wrap",
                !expanded && text.length > LONG_TEXT && "line-clamp-5",
              )}
              aria-expanded={expanded}
              onClick={() => !endsSelection() && onExpand()}
            >
              {text}
            </p>
          )}
          <div className="text-muted-foreground flex items-center gap-3 text-xs">
            <Link href={explorerHref(source, lineId)} className="font-mono underline-offset-2 hover:underline">
              {lineId}
            </Link>
            <TakeSelector
              source={source}
              file={fileOf(source, line)}
              version={version ?? null}
              takes={line.take?.takes ?? 0}
              canRestore={canRegenerate}
              onRestored={onRestored}
            />
            {detail.stale ? <OutdatedNote /> : null}
          </div>
        </>
      )}

      <div className={cn("mt-1 grid gap-2", showEdit && canOverride ? "grid-cols-2" : "grid-cols-3")}>
        <Button variant="outline" className="h-11" disabled={!detail?.audioSrc} onClick={onPlay}>
          {picked && playing ? <Pause /> : <Play />}
          {picked && playing ? t.reports.pause : t.reports.play}
          <Hint>[Space]</Hint>
        </Button>
        {showEdit ? (
          <Button
            variant="outline"
            className="h-11"
            disabled={!canEditText || !hasText || busy !== null}
            onClick={() => onEdit("original")}
          >
            <Pencil />
            {t.reports.editLineButton}
            <Hint>[E]</Hint>
          </Button>
        ) : null}
        {canOverride ? (
          <Button
            variant="outline"
            className="h-11"
            disabled={!hasText || busy !== null}
            title={t.catalogue.row.overrideTitle}
            onClick={() => onEdit("override")}
          >
            <Speech />
            {t.catalogue.row.override}
            <Hint>[O]</Hint>
          </Button>
        ) : null}
        <Button
          variant="outline"
          className="h-11"
          disabled={!canRegenerateLine || busy !== null}
          onClick={onRegenerate}
          title={
            !canRegenerate
              ? t.reports.cannotRegenerate
              : unwritten
                ? t.reports.noStoryToVoice
                : t.reports.regenerateThis
          }
        >
          <RefreshCw className={cn(regenerating && "animate-spin")} />
          {regenerating ? t.reports.working : t.reports.regenerate}
          <Hint>[R]</Hint>
        </Button>
      </div>
      {detail && !detail.audioSrc ? <p className="text-muted-foreground text-xs">{t.reports.noAudioOnFile}</p> : null}
      {notice ? <p className="text-xs text-emerald-500">{notice}</p> : null}
    </section>
  );
}

type View = {
  looked: Looked | undefined;
  line: SourceLine | null;
  version: number | undefined;
  detail: ReturnType<typeof detailOf> | null;
  /** Whether the line has text in the language to edit or override. */
  hasText: boolean;
  canRegenerateLine: boolean;
};

function lineIdsOf(group: ReportGroup, addressLines: Record<string, string[]>): string[] {
  const picked = group.reports[0].lineId;
  return picked ? [picked] : (addressLines[group.key] ?? []);
}

/** Only where there is a keyboard to press it with: a phone has no use for the hint. */
function Hint({ children }: { children: ReactNode }) {
  return <span className="hidden opacity-60 pointer-fine:inline">{children}</span>;
}

/** Never shows the reporter's email or address: who they are is not what triage weighs. */
function ReportPreview({
  report,
  expanded,
  latestPacks,
  canContribute,
  onFixed,
}: {
  report: Report;
  expanded: boolean;
  latestPacks: PackVersions;
  canContribute: boolean;
  onFixed: () => void;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <article className="bg-card cursor-pointer rounded-lg border px-3 py-2.5" onClick={() => !endsSelection() && setOpened(!opened)}>
      <div className="text-muted-foreground flex items-center gap-2 text-xs">
        <span className="bg-muted text-foreground rounded px-1.5 py-0.5 font-medium">
          {CATEGORY_COLUMN[report.category]}
        </span>
        <span className="truncate">{report.name ?? "anonymous"}</span>
        <span className="ml-auto shrink-0">{ago(report.createdAt)}</span>
      </div>
      <p
        className={cn(
          "mt-1.5 text-sm break-words whitespace-pre-wrap",
          !expanded && !opened && "line-clamp-3",
        )}
      >
        {report.body}
      </p>
      <ReportContextNote context={report.context} latestPacks={latestPacks}>
        {canContribute && report.source !== "places" && report.source !== "bosses" && report.context?.text?.trim() ? (
          <ReportContribution report={report} onFixed={onFixed} />
        ) : null}
        <InfillLink report={report} />
      </ReportContextNote>
    </article>
  );
}
