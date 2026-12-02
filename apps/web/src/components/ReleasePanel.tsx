"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePlace } from "@/components/LangProvider";

import { Button } from "@/components/ui/button";
import ReleaseLog from "@/components/ReleaseLog";
import ReleaseReview from "@/components/ReleaseReview";
import { Toaster, useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { useLocalDates } from "@/components/useLocalDates";
import { langName, type Lang, withLang } from "@/lib/lang";
import { cn } from "@/lib/utils";
import {
  isSettled,
  RELEASE_SECTIONS,
  type PendingView,
  type ReleaseBump,
  type ReleaseSection,
  type ReleaseView,
  type RunView,
} from "@/lib/releases/sections";
import PackIcon from "@/components/PackIcon";
import type { PackIcons as PackIconFiles } from "@/lib/pack-icons/store";
import { SOURCE_LABELS } from "@/lib/reports/reports";

const POLL_MS = 15_000;
const FOCUS_MIN_MS = 10_000;

const SINCE: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
const WHEN: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" };

const SHOWN: Record<RunView["state"], string> = {
  queued: "Waiting its turn",
  dispatching: "Starting",
  running: "Running",
  awaiting_review: "Waiting for review",
  approved: "Being listed",
  done: "Done",
  unchanged: "Nothing changed",
  failed: "Failed",
  rejected: "Not approved",
  superseded: "Replaced",
};

/** What came of a settled run. */
export function outcomeText(run: RunView): string {
  if (run.kind === "delist") return run.state === "done" ? "Delisted by a site owner." : "A site owner's delisting did not go through.";
  if (run.state === "awaiting_review") return "Waiting for a site owner to review it.";
  if (run.state === "approved") return "Approved by a site owner; being listed.";
  if (run.state === "rejected") return `Not approved: ${run.reviewNote ?? ""}`;
  if (run.state === "superseded") return "Replaced by a newer version before it was reviewed.";
  if (run.state === "done") return run.version ? `Released ${run.version}.` : "Released.";
  return run.error ? `Nothing was released: ${run.error}` : "Nothing was released.";
}

function RunLink({ run, children }: { run: RunView; children: React.ReactNode }) {
  if (!run.githubUrl) return <>{children}</>;
  return (
    <a href={run.githubUrl} target="_blank" rel="noreferrer" className="underline underline-offset-4">
      {children}
    </a>
  );
}

/**
 * The team's active run in `lang`, which its section's card shows as releasing: its release, or the
 * listing of its approved version. A site owner's delisting is not the team's to watch there.
 */
export const ownRun = (view: ReleaseView, lang: Lang) =>
  view.active?.own && view.active.lang === lang && view.active.kind !== "delist" ? view.active : null;

const lastSettled = (view: ReleaseView, section: ReleaseSection) =>
  view.recent.find((run) => run.section === section && isSettled(run.state));

/**
 * The team's release of `section` in `lang` waiting for another to end. Not a site owner's queued
 * promotion or delisting: the team may neither cancel it nor be kept from pressing by it.
 */
export const queuedRun = (view: ReleaseView, lang: Lang, section: ReleaseSection) =>
  view.recent.find((run) => run.section === section && run.lang === lang && run.state === "queued" && run.kind === "release") ??
  null;

// A shell, because useToast has to find a provider above the component that calls it.
export default function ReleasePanel(props: { lang: Lang; initial: ReleaseView; icons: PackIconFiles }) {
  return (
    <Toaster>
      <Panel {...props} />
    </Toaster>
  );
}

function Panel({ lang, initial, icons }: { lang: Lang; initial: ReleaseView; icons: PackIconFiles }) {
  const place = usePlace();
  const toast = useToast();
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pressing, setPressing] = useState(false);
  // Checks in a row that got no answer; without it a stale "running" looks like a live one.
  const [missed, setMissed] = useState(0);
  const running = view.active !== null;
  // A queued run of the team's also wants watching, to show it start.
  const watched = running || view.recent.some((run) => run.state === "queued");
  const watching = useRef(ownRun(initial, lang)?.section ?? null);
  const asked = useRef(0);
  // Which ask an answer belongs to: a focus check still out when a press asks again must not land
  // after the press's answer and take its run back off the page.
  const asks = useRef(0);

  const refresh = useCallback(async (): Promise<boolean> => {
    asked.current = Date.now();
    const ask = ++asks.current;
    const response = await fetch(withLang(place, `/api/releases`), { cache: "no-store" }).catch(() => null);
    const next = response?.ok ? ((await response.json().catch(() => null)) as ReleaseView | null) : null;
    if (ask !== asks.current) return true;
    if (!next) {
      setMissed((count) => count + 1);
      return false;
    }
    setMissed(0);
    setView(next);
    const section = watching.current;
    const now = ownRun(next, lang)?.section ?? null;
    watching.current = now;
    if (section && !now) {
      const settled = lastSettled(next, section);
      if (settled) {
        toast({
          tone: settled.state === "failed" ? "error" : "info",
          title: `${SOURCE_LABELS[section]} in ${langName(lang)}`,
          detail: outcomeText(settled),
        });
      }
    }
    return true;
  }, [place, toast]);

  useEffect(() => {
    if (!watched) return;
    // A hidden tab asking every 15 s could last the hours a release takes.
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [watched, refresh]);

  // The interval skips a hidden tab, and a release lasts long enough to switch away from, so
  // coming back asks at once instead of showing a finished run as running until the next tick.
  // It also catches a run another admin started from their browser.
  useEffect(() => {
    // Each answer counts every section's unreleased lines, so switching windows back and forth
    // asks at most once in a while; a poll in progress already keeps a running release current.
    const look = () => {
      if (!document.hidden && Date.now() - asked.current > FOCUS_MIN_MS) void refresh();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("focus", look);
    };
  }, [refresh]);


  const ours = ownRun(view, lang);

  async function release(section: ReleaseSection, bump: ReleaseBump, notes: string) {
    setPressing(true);
    setError(null);
    const response = await fetch(withLang(place, `/api/releases`), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, bump, notes }),
    }).catch(() => null);
    let refused: string | null = null;
    if (!response) refused = "Could not reach the server.";
    else if (!response.ok) {
      const { error: message } = (await response.json().catch(() => ({}))) as { error?: string };
      refused = message ?? "Something went wrong.";
    }
    if (refused) {
      setError(`Nothing was released: ${refused}`);
      toast({ tone: "error", title: "Nothing was released", detail: refused });
    }
    // A refused press may still leave a run to show, and a good one starts the polling. Polling
    // runs only while the page knows of a run, so a lost answer here is asked once more.
    if (!(await refresh()) && !refused) setTimeout(() => void refresh(), 5_000);
    setPressing(false);
  }

  async function cancel(run: RunView) {
    setError(null);
    const response = await fetch(`/api/releases/${run.id}`, { method: "DELETE" }).catch(() => null);
    if (!response?.ok) {
      const { error: message } = ((await response?.json().catch(() => ({}))) ?? {}) as { error?: string };
      setError(`It was not cancelled: ${message ?? "could not reach the server."}`);
    }
    await refresh();
  }

  const { active } = view;
  const elsewhere = active && !ours ? active : null;
  const where = elsewhere && (
    <>
      <span className="font-medium capitalize">{elsewhere.section}</span> in {langName(elsewhere.lang)}
    </>
  );
  const holdUp = active ? `${SOURCE_LABELS[active.section]} in ${langName(active.lang)}` : null;
  return (
    <div>
      {error && (
        <p role="alert" className="text-destructive mb-3 text-sm">
          {error}
        </p>
      )}
      {running && missed >= 2 && (
        <p role="status" className="text-muted-foreground mb-3 text-sm">
          The site has not answered the last {missed} checks, so this may be out of date. Still
          trying; reloading the page also works.
        </p>
      )}
      {/* The team's own run in this language shows on its section's card. */}
      {elsewhere && (
        <div className="border-primary/35 bg-primary/10 mb-5 flex items-center gap-3 rounded-lg border px-4 py-3 text-sm">
          <span aria-hidden className="bg-primary size-2 shrink-0 animate-pulse rounded-full motion-reduce:animate-none" />
          <p>
            {elsewhere.own && elsewhere.kind === "delist" ? (
              <>{where} is being delisted by a site owner.</>
            ) : elsewhere.own ? (
              <RunLink run={elsewhere}>
                {where}: {elsewhere.step ?? SHOWN[elsewhere.state]}
              </RunLink>
            ) : (
              <>{where} is releasing for another team.</>
            )}{" "}
            <span className="text-muted-foreground">
              {view.onDroplet
                ? "Only one release runs at a time; a release you press now waits its turn."
                : "Only one release runs at a time; yours can start once it ends."}
            </span>
          </p>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {RELEASE_SECTIONS.map((section) => (
          <SectionCard
            key={section}
            section={section}
            lang={lang}
            pending={view.pending[section]}
            icon={icons[section] ?? null}
            // A new icon is something to release, so the cards ask again once one is set.
            onIconChange={() => void refresh()}
            last={lastSettled(view, section)}
            released={view.released[section]}
            current={ours?.section === section ? ours : null}
            queued={queuedRun(view, lang, section)}
            onCancel={(run) => void cancel(run)}
            disabled={
              pressing || (running && (!view.onDroplet || ours?.section === section)) || queuedRun(view, lang, section) !== null
            }
            waitingFor={running && ours?.section !== section ? holdUp : null}
            bumpable={view.onDroplet}
            onRelease={(bump, notes) => void release(section, bump, notes)}
          />
        ))}
      </div>
    </div>
  );
}

/** One section's pack: the version last released from here, who released it when, and the button. */
function SectionCard({
  section,
  lang,
  pending,
  icon,
  onIconChange,
  last,
  released,
  current,
  queued,
  onCancel,
  disabled,
  waitingFor,
  bumpable,
  onRelease,
}: {
  section: ReleaseSection;
  lang: Lang;
  pending: PendingView;
  /** The team's icon file for the section, base64; null for the default. */
  icon: string | null;
  onIconChange: () => void;
  /** Its newest settled run. */
  last: RunView | undefined;
  /** Its newest run that released, however far back. */
  released: RunView | undefined;
  current: RunView | null;
  /** Its run waiting for another to end. */
  queued: RunView | null;
  onCancel: (run: RunView) => void;
  disabled: boolean;
  /** The run this card's button waits on, when it is another section's or language's. */
  waitingFor: string | null;
  /** Whether the review may offer patch, minor and major (ReleaseView.onDroplet). */
  bumpable: boolean;
  onRelease: (bump: ReleaseBump, notes: string) => void;
}) {
  const t = useUiText();
  const date = useLocalDates();
  const logRun = current ?? last;
  const [reviewing, setReviewing] = useState(false);
  const total = pending.count + pending.textChanges;
  const nothing = total === 0 && !pending.icon;
  const tag = current
    ? { text: "Releasing", tone: "border-primary/35 text-primary-ink" }
    : nothing && pending.since
      ? { text: "Up to date", tone: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" }
      : !pending.since && pending.count
        ? { text: "First release", tone: "border-primary/35 bg-primary/10 text-primary-ink" }
        : total
          ? { text: `${total.toLocaleString()} to release`, tone: "border-primary/35 bg-primary/10 text-primary-ink" }
          : null;
  return (
    <article className={cn("bg-card flex flex-col gap-3 rounded-lg border p-4", (current || total > 0) && "border-primary/30")}>
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <PackIcon section={section} initial={icon} onChange={onIconChange} />
          <h2 className="flex items-center gap-2.5 font-semibold capitalize">
            {section}
            {tag && <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium normal-case", tag.tone)}>{tag.text}</span>}
          </h2>
        </div>
        <span className="text-muted-foreground font-mono text-sm">
          {released?.version ? `v${released.version}` : "no version yet"}
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t.release.lastRelease}</dt>
        <dd className="tabular-nums">
          {released?.startedAt ? (
            <>
              <time dateTime={released.finishedAt ?? released.startedAt}>
                {date(released.finishedAt ?? released.startedAt, WHEN)}
              </time>
              {released.by && <span className="text-muted-foreground"> · {released.by}</span>}
            </>
          ) : (
            <span className="text-muted-foreground">{t.release.notReleasedYet}</span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t.release.unreleased}</dt>
        <dd className="tabular-nums">
          {nothing ? (
            <span className="text-muted-foreground">
              {pending.since ? "Nothing new. Players have all of it." : "No audio live yet"}
            </span>
          ) : (
            <>
              {pending.count > 0 && (
                <>
                  <span className="text-primary-ink font-semibold">
                    {pending.count.toLocaleString()} {pending.count === 1 ? "line" : "lines"}
                  </span>
                  <span className="text-muted-foreground">
                    {pending.since
                      ? ` · ${(pending.count - pending.restored).toLocaleString()} new${pending.restored ? `, ${pending.restored} put back` : ""}`
                      : " · everything live"}
                  </span>
                </>
              )}
              {pending.textChanges > 0 && (
                <span className={pending.count > 0 ? "text-muted-foreground" : "text-primary-ink font-semibold"}>
                  {pending.count > 0 ? " · " : ""}
                  {pending.textChanges.toLocaleString()} {pending.textChanges === 1 ? "text change" : "text changes"}
                </span>
              )}
              {pending.icon && (
                <span className={total > 0 ? "text-muted-foreground" : "text-primary-ink font-semibold"}>
                  {total > 0 ? " · " : ""}
                  {t.releases.icons.changed}
                </span>
              )}
            </>
          )}
        </dd>
        <dt className="text-muted-foreground">{t.release.status}</dt>
        <dd className="min-w-0">
          {current ? (
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <span aria-hidden className="bg-primary size-2 animate-pulse rounded-full motion-reduce:animate-none" />
              <RunLink run={current}>{current.step ?? SHOWN[current.state]}</RunLink>
              {current.startedAt && (
                <span className="text-muted-foreground tabular-nums">since {date(current.startedAt, SINCE)}</span>
              )}
            </span>
          ) : queued ? (
            <span className="inline-flex flex-wrap items-center gap-x-2">
              <span aria-hidden className="bg-muted-foreground size-2 rounded-full" />
              {waitingFor ? `Waiting for ${waitingFor} to finish` : SHOWN.queued}
              <Button variant="link" size="sm" className="h-auto px-0" onClick={() => onCancel(queued)}>
                Cancel
              </Button>
            </span>
          ) : last ? (
            <span
              className={cn(
                "inline-flex flex-wrap items-center gap-x-2",
                (last.state === "failed" || last.state === "rejected") && "text-destructive",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "size-2 rounded-full",
                  last.state === "done"
                    ? "bg-emerald-400"
                    : last.state === "failed" || last.state === "rejected"
                      ? "bg-destructive"
                      : last.state === "awaiting_review" || last.state === "approved"
                        ? "bg-primary"
                        : "bg-muted-foreground",
                )}
              />
              {outcomeText(last)}
              {last.githubUrl && <RunLink run={last}>{t.release.run}</RunLink>}
            </span>
          ) : (
            <span className="text-muted-foreground">{t.release.ready}</span>
          )}
        </dd>
      </dl>
      {current && <Progress run={current} />}
      <div className="mt-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2 border-t pt-3">
        <div className="mr-auto flex min-w-0 flex-wrap items-center gap-x-3">
          {logRun && <ReleaseLog run={logRun} />}
          {current ? (
            <p className="text-muted-foreground text-xs">{t.release.releasingNow}</p>
          ) : queued ? (
            <p className="text-muted-foreground text-xs">{t.release.startsByItself}</p>
          ) : (
            waitingFor && !bumpable && <p className="text-muted-foreground text-xs">Waits for {waitingFor} to finish.</p>
          )}
        </div>
        {/* The count sees audio and text, not lines removed by a fold; the release decides. */}
        {nothing && !disabled && (
          <Button variant="link" size="sm" className="text-muted-foreground px-0" onClick={() => setReviewing(true)}>
            Release anyway
          </Button>
        )}
        <Button
          disabled={disabled || nothing}
          onClick={() => setReviewing(true)}
          title={nothing && pending.since ? "No audio or text changed in this section since its last release." : undefined}
          variant={disabled || nothing ? "outline" : "default"}
        >
          {current
            ? "Releasing…"
            : queued
              ? "Waiting its turn"
              : nothing
              ? "Nothing to release"
              : total > 0
                ? `Review release · ${total.toLocaleString()}`
                : "Review release"}
        </Button>
      </div>
      <ReleaseReview
        open={reviewing}
        onOpenChange={setReviewing}
        section={section}
        lang={lang}
        pending={pending}
        version={released?.version}
        bumpable={bumpable}
        onRelease={onRelease}
      />
    </article>
  );
}

/**
 * How far a run is, from what release.mjs announces: its "step 2 of 5", and within the upload
 * the "100/415 blobs" it counts. A run that announces neither shows no bar rather than a guess.
 */
function Progress({ run }: { run: RunView }) {
  const t = useUiText();
  const step = /step (\d+) of (\d+)/.exec(run.step ?? "");
  if (!step) return null;
  const [at, of] = [Number(step[1]), Number(step[2])];
  const blobs = [...(run.log ?? "").matchAll(/^\s*(\d+)\/(\d+) blobs$/gm)].at(-1);
  const within = blobs ? Number(blobs[1]) / Number(blobs[2]) : 0;
  const share = Math.min(1, (at - 1 + within) / of);
  return (
    <div>
      <div
        role="progressbar"
        aria-label={t.release.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <div
          className="bg-primary h-full rounded-full transition-[width] duration-700 ease-out"
          style={{ width: `${Math.max(4, share * 100)}%` }}
        />
      </div>
      <p className="text-muted-foreground mt-1.5 flex justify-between text-xs tabular-nums">
        <span>
          Step {at} of {of}
        </span>
        {blobs && (
          <span>
            {blobs[1]} of {blobs[2]} files uploaded
          </span>
        )}
      </p>
    </div>
  );
}
