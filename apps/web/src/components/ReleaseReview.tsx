"use client";

import { ChevronDown, Pause, Play } from "lucide-react";
import { usePlace } from "@/components/LangProvider";
import { useEffect, useMemo, useRef, useState } from "react";

import Avatar from "@/components/Avatar";
import { TEXTAREA } from "@/components/packs/common";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useLocalDates } from "@/components/useLocalDates";
import { langName, withLang, type Lang } from "@/lib/lang";
import {
  RELEASE_BUMPS,
  RELEASE_NOTES_MAX,
  type PendingChange,
  type PendingView,
  type ReleaseBump,
  type ReleaseSection,
  type ReviewTeam,
} from "@/lib/releases/sections";
import { fill } from "@/lib/site-text/format";
import type { UiText } from "@/lib/ui-text/en";
import { cn, endsSelection } from "@/lib/utils";

type Words = UiText["releases"];

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

const lines = (words: Words, n: number) => fill(n === 1 ? words.lineOne : words.lineMany, { n: n.toLocaleString() });

/** "q:123:accept" reads as its moment; ids of the other sections say nothing a reader needs. */
const MOMENTS = { accept: "momentAccept", progress: "momentProgress", complete: "momentComplete" } as const;

function momentOf(words: Words, change: PendingChange): string | null {
  const id = change.lineId ?? "";
  if (id.startsWith("g:")) return words.gossip;
  const moment = /^q:\d+:([a-z]+)/.exec(id)?.[1];
  const named = moment ? MOMENTS[moment as keyof typeof MOMENTS] : undefined;
  return named ? words[named] : moment ?? null;
}

/** Null for a take in the line's own voice, whose id names none. */
function voiceOf(change: PendingChange): string | null {
  return change.lineId?.split("~")[1] ?? null;
}

function headingOf(words: UiText, change: PendingChange): string {
  if (change.title) return change.title;
  if (!change.text) return words.releases.withoutText;
  const quest = /^q:(\d+):/.exec(change.lineId ?? "")?.[1];
  return quest ? fill(words.catalogue.row.questFallback, { id: quest }) : (change.lineId ?? change.file);
}

/** The version a bump makes of `from`; null when nothing was released from here to count from. */
export function bumped(from: string | null | undefined, bump: ReleaseBump): string | null {
  const parts = from?.split(".").map(Number);
  if (!parts || parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const [major, minor, patch] = parts;
  return bump === "major" ? `${major + 1}.0.0` : bump === "minor" ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

/** `person` is a user id, null for takes with nobody named, undefined for everyone. */
type Filter = { kind: "all" | "new" | "restored"; person?: string | null; q: string };

/**
 * A team's waiting version (`runId`) as a site owner reviews it: each line plays the take the
 * version was built with, and `actions` (approve, reject) replace the release button.
 */
type AsReviewed = { runId: string; team: ReviewTeam; actions: React.ReactNode };

/** Where version `version` of `file` plays for a site owner reviewing the release `runId`, of another team. */
export function stagedTakeUrl(runId: string, file: string, version: number): string {
  return `/api/releases/${runId}/take?${new URLSearchParams({ file, version: String(version) })}`;
}

/**
 * The step before a release: what goes out, who made it, every line to read and hear, and the
 * version it goes out as. Closing it releases nothing. With `reviewed`, the same view of a team's
 * staged version for a site owner.
 */
export default function ReleaseReview({
  open,
  onOpenChange,
  section,
  lang,
  pending,
  version,
  bumpable,
  previewable = false,
  onRelease,
  reviewed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  section: ReleaseSection;
  lang: Lang;
  pending: PendingView;
  /**
   * The version the last release from here made, which the preview counts from. An estimate:
   * the release bumps whatever the channel has, and a release from the Manager or a script
   * would have moved that without the site knowing.
   */
  version: string | null | undefined;
  bumpable: boolean;
  previewable?: boolean;
  onRelease: (bump: ReleaseBump, notes: string, preview: boolean) => void;
  reviewed?: AsReviewed;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <Review
          section={section}
          lang={lang}
          pending={pending}
          version={version}
          bumpable={bumpable}
          previewable={previewable}
          reviewed={reviewed}
          onCancel={() => onOpenChange(false)}
          onRelease={(bump, notes, preview) => {
            onOpenChange(false);
            onRelease(bump, notes, preview);
          }}
        />
      )}
    </Dialog>
  );
}

function Review({
  section,
  lang,
  pending: counted,
  version,
  bumpable,
  previewable = false,
  reviewed,
  onCancel,
  onRelease,
}: {
  section: ReleaseSection;
  lang: Lang;
  pending: PendingView;
  version: string | null | undefined;
  bumpable: boolean;
  previewable?: boolean;
  reviewed?: AsReviewed;
  onCancel: () => void;
  onRelease: (bump: ReleaseBump, notes: string, preview: boolean) => void;
}) {
  const place = usePlace();
  const date = useLocalDates();
  const words = useUiText();
  const t = words.releases;
  // The page carries the counts alone; the lines themselves are asked for here, once.
  const [loaded, setLoaded] = useState<PendingView | null>(null);
  const [failed, setFailed] = useState(false);
  const runId = reviewed?.runId;
  useEffect(() => {
    let live = true;
    const url = runId ? `/api/releases/${runId}/review` : withLang(place, `/api/releases?${new URLSearchParams({ section })}`);
    fetch(url, { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<{ pending: PendingView }>) : null))
      .then((body) => live && (body ? setLoaded(body.pending) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [place, section, runId]);
  const pending = loaded ?? counted;
  const [bump, setBump] = useState<ReleaseBump>("patch");
  const [notes, setNotes] = useState("");
  const [filter, setFilter] = useState<Filter>({ kind: "all", q: "" });
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const name = words.menu.sectionsNav[section];
  // Without a bump the release keeps the version GitHub's workflow gives it, which nothing here knows.
  const next = bumpable ? bumped(version, bump) : null;
  const created = pending.count - pending.restored;

  const shown = useMemo(() => {
    const needle = filter.q.trim().toLowerCase();
    return pending.changes.filter(
      (change) =>
        (filter.kind === "all" || change.kind === filter.kind) &&
        (filter.person === undefined || change.byId === filter.person) &&
        (!needle || [change.title, change.text, change.lineId].some((field) => field?.toLowerCase().includes(needle))),
    );
  }, [pending.changes, filter]);

  // Consecutive lines of one quest, zone or book under one heading; the list stays newest first.
  const groups = useMemo(() => {
    const out: { title: string; changes: PendingChange[] }[] = [];
    for (const change of shown) {
      const title = headingOf(words, change);
      const last = out.at(-1);
      if (last && last.title === title) last.changes.push(change);
      else out.push({ title, changes: [change] });
    }
    return out;
  }, [shown, words]);

  function play(change: PendingChange) {
    const key = `${change.file}:${change.version}`;
    const element = audio.current;
    if (!element) return;
    if (playing === key) {
      element.pause();
      setPlaying(null);
      return;
    }
    // Another team's version through the route only site owners may ask: the take routes serve
    // another team only its live takes.
    element.src = reviewed
      ? stagedTakeUrl(reviewed.runId, change.file, change.version)
      : withLang(place, `/api/takes/audio?${new URLSearchParams({ source: section, file: change.file, version: String(change.version) })}`);
    void element.play().catch(() => setPlaying(null));
    setPlaying(key);
  }

  const chip = (active: boolean) =>
    cn(
      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
      active ? "bg-muted text-foreground border-transparent" : "text-muted-foreground hover:text-foreground",
    );

  return (
    <DialogContent className="grid max-h-[min(52rem,calc(100dvh-2rem))] max-w-[min(50rem,calc(100vw-2rem))] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0">
      <audio ref={audio} onEnded={() => setPlaying(null)} className="hidden" />
      <header className="pt-4 pr-12 pb-3 pl-5">
        <DialogTitle className="text-lg">
          {reviewed
            ? fill(t.titleReviewed, { team: reviewed.team.name, section: name, lang: langName(lang) })
            : fill(t.titleRelease, { section: name, lang: langName(lang) })}
        </DialogTitle>
        <DialogDescription className="mt-1.5">
          {pending.since
            ? fill(reviewed ? t.sinceTeam : t.sinceAny, { date: date(pending.since) })
            : reviewed
              ? t.nothingReleasedTeam
              : t.nothingReleasedHere}{" "}
          {reviewed ? t.reviewedLines : t.playersNext}
        </DialogDescription>
        {pending.count > 0 && (
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <Tile highlight value={pending.count.toLocaleString()} label={t.linesChange} />
            <Tile
              value={
                <>
                  {created.toLocaleString()} <small className="text-xs font-medium text-emerald-300">{t.newWord}</small>
                  {pending.restored > 0 && (
                    <>
                      {" "}
                      {pending.restored.toLocaleString()} <small className="text-xs font-medium text-sky-300">{t.putBack}</small>
                    </>
                  )}
                </>
              }
              label={pending.restored > 0 ? t.newTakesRestored : t.newTakes}
            />
            <Tile
              value={
                <span className="flex gap-1">
                  {pending.people.slice(0, 4).map((person) => (
                    <Avatar key={person.id ?? "nobody"} name={person.name} />
                  ))}
                </span>
              }
              label={pending.people.map((person) => `${person.name ?? t.unnamed} ${person.count}`).join(" · ") || t.nobody}
            />
          </div>
        )}
      </header>

      {pending.count > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-y px-5 py-2.5">
          <button type="button" className={chip(filter.kind === "all")} onClick={() => setFilter({ ...filter, kind: "all" })}>
            {t.all} <b className="font-semibold">{pending.count}</b>
          </button>
          <button type="button" className={chip(filter.kind === "new")} onClick={() => setFilter({ ...filter, kind: "new" })}>
            <Kind kind="new" /> <b className="font-semibold">{created}</b>
          </button>
          {pending.restored > 0 && (
            <button
              type="button"
              className={chip(filter.kind === "restored")}
              onClick={() => setFilter({ ...filter, kind: "restored" })}
            >
              <Kind kind="restored" /> <b className="font-semibold">{pending.restored}</b>
            </button>
          )}
          {pending.people.length > 1 &&
            pending.people.map((person) => (
              <button
                key={person.id ?? "nobody"}
                type="button"
                aria-pressed={filter.person === person.id}
                className={chip(filter.person === person.id)}
                onClick={() => setFilter({ ...filter, person: filter.person === person.id ? undefined : person.id })}
              >
                <Avatar name={person.name} small />
                {person.name ?? t.unnamed} <b className="font-semibold">{person.count}</b>
              </button>
            ))}
          <Input
            type="search"
            placeholder={t.searchTitleOrText}
            aria-label={t.searchTheLines}
            value={filter.q}
            onChange={(event) => setFilter({ ...filter, q: event.target.value })}
            className="ml-auto h-8 w-52 max-w-full"
          />
        </div>
      ) : (
        <div className="border-t" />
      )}

      <div className="min-h-24 overflow-auto">
        {pending.textChanges > 0 && (
          <p className="text-muted-foreground border-b px-5 py-2.5 text-sm">
            {pending.count > 0 && t.also}
            <span className="text-foreground font-medium">{lines(t, pending.textChanges)}</span>
            {t.textChangedBefore}
          </p>
        )}
        {pending.count === 0 && pending.textChanges === 0 && (
          <p className="text-muted-foreground px-5 py-6 text-sm">{t.nothingCounted}</p>
        )}
        {loaded && pending.count > 0 && shown.length === 0 && (
          <p className="text-muted-foreground px-5 py-6 text-sm">{t.noLineMatches}</p>
        )}
        {groups.map((group, index) => (
          <section key={`${group.title}:${index}`}>
            <h3 className="bg-muted/60 sticky top-0 z-[1] flex justify-between border-b px-5 py-1.5 text-xs font-semibold">
              {group.title}
              <span className="text-muted-foreground font-normal">{lines(t, group.changes.length)}</span>
            </h3>
            {group.changes.map((change) => {
              const key = `${change.file}:${change.version}`;
              return (
                <Line
                  key={`${key}:${change.kind}`}
                  change={change}
                  playing={playing === key}
                  onPlay={() => play(change)}
                  reviewed={reviewed !== undefined}
                />
              );
            })}
          </section>
        ))}
        {!loaded && pending.count > 0 && (
          <p className="text-muted-foreground px-5 py-6 text-sm">
            {failed ? t.loadFailed : t.loadingLines}
          </p>
        )}
        {loaded && pending.count > pending.changes.length && (
          <p className="text-muted-foreground px-5 py-3 text-xs">
            {fill(t.showingNewest, {
              shown: pending.changes.length.toLocaleString(),
              total: lines(t, pending.count),
            })}
          </p>
        )}
      </div>

      {reviewed ? (
        <footer className="bg-muted/30 border-t px-5 py-3">{reviewed.actions}</footer>
      ) : (
        <footer className="bg-muted/30 border-t">
          {/* Only a release on the droplet carries notes to the channel; the workflow's does not. */}
          {bumpable && (
            <label className="block px-5 pt-3">
              <span className="text-muted-foreground mb-1 block text-sm">{t.notesLabel}</span>
              <textarea
                className={TEXTAREA}
                rows={3}
                maxLength={RELEASE_NOTES_MAX}
                placeholder={t.notesPlaceholder}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
              />
              <span className="text-muted-foreground mt-1 block text-xs">{t.notesHint}</span>
            </label>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
            <span
              className="text-muted-foreground flex-1 text-sm"
              title={next ? t.versionHint : undefined}
            >
              {t.versionLabel}
              <span className="text-foreground font-mono">
                {next
                  ? fill(t.versionAbout, { from: String(version), to: next })
                  : bumpable
                    ? t.versionFirstRelease
                    : t.versionWorkflow}
              </span>
            </span>
            {bumpable && (
              <div role="group" aria-label={t.versionBump} className="flex overflow-hidden rounded-md border text-sm">
                {RELEASE_BUMPS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={bump === option}
                    onClick={() => setBump(option)}
                    className={cn(
                      "px-3 py-1 capitalize",
                      bump === option ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t.bumps[option]}
                  </button>
                ))}
              </div>
            )}
            <Button variant="ghost" onClick={onCancel}>
              {words.common.cancel}
            </Button>
            {previewable && (
              <Button variant="outline" onClick={() => onRelease(bump, notes, true)}>
                {t.releasePreview}
              </Button>
            )}
            <Button onClick={() => onRelease(bump, notes, false)}>
              {pending.count + pending.textChanges > 0
                ? fill(pending.count + pending.textChanges === 1 ? t.releaseOne : t.releaseMany, {
                    n: (pending.count + pending.textChanges).toLocaleString(),
                  })
                : t.releaseAnyway}
            </Button>
          </div>
          <p className="text-muted-foreground px-5 pb-2.5 text-xs">{t.countedNote}</p>
        </footer>
      )}
    </DialogContent>
  );
}

function Line({
  change,
  playing,
  onPlay,
  reviewed,
}: {
  change: PendingChange;
  playing: boolean;
  onPlay: () => void;
  reviewed: boolean;
}) {
  const date = useLocalDates();
  const words = useUiText();
  const t = words.releases;
  const row = words.catalogue.row;
  const [expanded, setExpanded] = useState(false);

  function toggleFromRow(event: React.MouseEvent<HTMLDivElement>) {
    if (!change.text || (event.target as HTMLElement).closest("button")) return;
    // A click that ends a drag over the text is someone copying it.
    if (endsSelection()) return;
    setExpanded((open) => !open);
  }

  return (
    <div
      onClick={toggleFromRow}
      className={cn(
        "hover:bg-muted/20 grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-3 border-b px-5 py-2.5",
        expanded ? "items-start" : "items-center",
      )}
    >
      <button
        type="button"
        onClick={onPlay}
        aria-label={playing ? t.pause : fill(t.play, { what: change.title ?? change.file })}
        className={cn(
          "bg-muted grid size-7 place-items-center rounded-full border",
          playing ? "border-primary text-primary-ink" : "hover:border-primary hover:text-primary-ink",
        )}
      >
        {playing ? <Pause className="size-3" fill="currentColor" /> : <Play className="ml-0.5 size-3" fill="currentColor" />}
      </button>
      <div className="min-w-0">
        <p className={cn("text-sm", expanded ? "break-words whitespace-pre-wrap" : "truncate")}>
          {change.text ? <>“{change.text}”</> : <span className="font-mono text-xs">{change.lineId ?? change.file}</span>}
        </p>
        <p className="text-muted-foreground text-xs">
          {[momentOf(t, change), change.text && voiceOf(change), `v${change.version}`].filter(Boolean).join(" · ")}
          {reviewed && change.current != null && (
            <span className="text-amber-300" title={t.recutTitle}>
              {fill(t.liveNow, { version: change.current })}
            </span>
          )}
        </p>
      </div>
      <div className="flex items-center gap-2.5 text-xs">
        <Kind kind={change.kind} />
        <span className="text-muted-foreground hidden items-center gap-1.5 whitespace-nowrap sm:inline-flex">
          <Avatar name={change.by} small />
          {change.by ?? "—"}
        </span>
        <span className="text-muted-foreground tabular-nums">{date(change.at, CLOCK)}</span>
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? row.collapse : row.showWhole}
          title={expanded ? row.collapseShort : row.showWhole}
          onClick={() => setExpanded((open) => !open)}
          className={cn("text-muted-foreground hover:text-foreground", !change.text && "invisible")}
        >
          <ChevronDown className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
        </button>
      </div>
    </div>
  );
}

function Tile({ value, label, highlight }: { value: React.ReactNode; label: string; highlight?: boolean }) {
  return (
    <div className={cn("bg-muted/30 rounded-lg border px-3 py-2.5", highlight && "border-primary/35")}>
      <div className="text-xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="text-muted-foreground truncate text-xs" title={label}>
        {label}
      </div>
    </div>
  );
}

function Kind({ kind }: { kind: PendingChange["kind"] }) {
  const t = useUiText().releases;
  return (
    <span
      className={cn(
        "rounded-full border px-2 py-0.5 text-xs whitespace-nowrap",
        kind === "new" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : "border-sky-400/30 bg-sky-400/10 text-sky-300",
      )}
    >
      {kind === "new" ? t.newWord : t.putBack}
    </span>
  );
}
