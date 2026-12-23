"use client";

import { PauseIcon, PlayIcon, SearchIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";

import AudioPlayer from "@/components/AudioPlayer";
import { StateWord } from "@/components/catalogue/RowParts";
import { usePlace } from "@/components/LangProvider";
import { Refreshing } from "@/components/Loading";
import Pagination from "@/components/Pagination";
import InfillRunPanel from "./InfillRunPanel";
import { send } from "@/components/voice-design/context";
import { usd } from "@/lib/generation/money";
import type { InfillClip, InfillFilter, InfillLine, InfillPage, InfillSpans, InfillState, InfillVariant } from "@/lib/infill/types";
import { CLASSES, RACES, wordsOf, type Kind, type Reader, type Span } from "@/lib/infill/words";
import { withLang } from "@/lib/lang";
import { cn } from "@/lib/utils";

const VALUES: Record<Kind, readonly string[]> = { race: RACES, class: CLASSES };
const FIELD = "cat-select tabular-nums";
/** As tall as a row's play button, so the first line of every cell sits level with it. */
const CELL_LINE = "flex min-h-7 items-center";

/** With a `span`, only that part of the file is played. */
type Sound = { src: string; title: string; meta: string; subtitle: string; downloadName: string; span?: Span };
type Sounding = { src: string | null; playing: boolean; play: (sound: Sound) => void };

const STATES: [InfillState, string][] = [
  ["untried", "Not tried"],
  ["tried", "Has variants"],
  ["made", "To hear"],
  ["flagged", "Flagged"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["failed", "Failed"],
];
/** The filters that find a line by its bulk variants, which are then listed under it. */
const LISTED: ReadonlySet<InfillState> = new Set(["made", "flagged", "approved", "rejected", "failed"]);

async function answer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? `The site answered ${response.status}.`);
  return body as T;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function useSounding() {
  const audio = useRef<HTMLAudioElement>(null);
  const [sound, setSound] = useState<Sound | null>(null);
  const [playing, setPlaying] = useState(false);

  // In an effect because the first press is what puts the bar, and its audio element, on the page.
  useEffect(() => {
    const el = audio.current;
    if (!el || !sound) return;
    el.currentTime = sound.span?.start ?? 0;
    // AudioPlayer reports a file that will not load.
    void el.play().catch(() => {});
    if (!sound.span) return;
    const { end } = sound.span;
    // Per frame: timeupdate comes four times a second, which would let the next word be heard.
    let frame = requestAnimationFrame(function watch() {
      if (el.currentTime >= end) el.pause();
      else frame = requestAnimationFrame(watch);
    });
    return () => cancelAnimationFrame(frame);
  }, [sound]);

  function play(next: Sound) {
    const el = audio.current;
    if (el && !next.span && sound?.src === next.src && !el.paused) el.pause();
    // Copied, so pressing the clip already loaded is still a change the effect sees.
    else setSound({ ...next });
  }

  const bar = sound && (
    <div className="fixed inset-x-0 bottom-0 z-40">
      <AudioPlayer
        audioRef={audio}
        src={sound.src}
        title={sound.title}
        meta={sound.meta}
        subtitle={sound.subtitle}
        downloadName={sound.downloadName}
        onPlayingChange={setPlaying}
      />
    </div>
  );
  return { sounding: { src: sound?.src ?? null, playing, play } satisfies Sounding, bar };
}

function Play({ sound, label, sounding }: { sound: Sound | null; label: string; sounding: Sounding }) {
  const current = sound !== null && sounding.src === sound.src;
  const on = current && sounding.playing;
  return (
    <button
      type="button"
      className="cat-play"
      aria-current={current}
      disabled={!sound}
      aria-label={`${on ? "Pause" : "Play"} ${label}`}
      onClick={() => sound && sounding.play(sound)}
    >
      {on ? <PauseIcon className="!ml-0" /> : <PlayIcon />}
    </button>
  );
}

export default function InfillLab({ initial, search = "" }: { initial: InfillPage; search?: string }) {
  const place = usePlace();
  const [found, setFound] = useState(initial);
  const [filter, setFilter] = useState<InfillFilter>({ kind: "any", state: "any", q: search, page: 1 });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshes, setRefreshes] = useState(0);
  const first = useRef(true);
  const { sounding, bar } = useSounding();

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const query = new URLSearchParams({ ...filter, page: String(filter.page) });
        const page = await answer<InfillPage>(await fetch(withLang(place, `/api/infill?${query}`), { signal: abort.signal }));
        setFound(page);
        setError(null);
      } catch (caught) {
        if (!abort.signal.aborted) setError(messageOf(caught));
      } finally {
        if (!abort.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [filter, place, refreshes]);

  const narrow = (patch: Partial<InfillFilter>) => setFilter({ ...filter, page: 1, ...patch });

  const chip = (label: string, pressed: boolean, patch: Partial<InfillFilter>) => (
    <button type="button" className="bs-chip" aria-pressed={pressed} onClick={() => narrow(patch)}>
      {label}
    </button>
  );
  const pagination = <Pagination page={found.page} pageCount={found.pages} onPage={(page) => setFilter({ ...filter, page })} />;

  return (
    <div className="bs">
      <div className="bs-wide">
        <InfillRunPanel onSettled={() => setRefreshes((was) => was + 1)} />
        <div className="cat-search">
          <div className="cat-q">
            <SearchIcon aria-hidden="true" />
            <input
              type="search"
              aria-label="Search"
              placeholder="Search text, NPC, voice or quest"
              value={filter.q}
              onChange={(event) => narrow({ q: event.target.value })}
            />
            {loading && <Refreshing />}
            <span className="vo-q-count" aria-live="polite">
              {found.total.toLocaleString()} {found.total === 1 ? "line" : "lines"}
            </span>
          </div>
          <div className="cat-row" role="group" aria-label="Filters">
            {chip("Race and class", filter.kind === "any", { kind: "any" })}
            {chip("Race ($r)", filter.kind === "race", { kind: "race" })}
            {chip("Class ($c)", filter.kind === "class", { kind: "class" })}
            <span className="cat-sep" aria-hidden="true" />
            {STATES.map(([state, label]) => (
              <Fragment key={state}>{chip(label, filter.state === state, { state: filter.state === state ? "any" : state })}</Fragment>
            ))}
          </div>
        </div>
        {error && <p role="alert" className="vo-alert mb-3">{error}</p>}
        {pagination}
        {found.lines.length === 0 ? (
          <p className="cat-empty">No line matches. Clear the search or a filter to see more.</p>
        ) : (
          <div className="cat-list">
            <table
              aria-busy={loading}
              className={cn("cat-table cat-top w-full min-w-[760px] table-fixed border-collapse text-sm transition-opacity", loading && "opacity-60")}
            >
              <colgroup>
                <col className="w-12" />
                <col />
                <col className="w-56" />
                <col className="w-36" />
                <col className="w-28" />
              </colgroup>
              <thead>
                <tr>
                  <th>
                    <span className="sr-only">Play</span>
                  </th>
                  <th>Line</th>
                  <th>Speaker</th>
                  <th>Variants</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {found.lines.map((line) => (
                  <Line
                    key={`${line.file}:${line.take?.version ?? 0}:${filter.state}:${line.variants.map((each) => each.id + each.state).join()}`}
                    line={line}
                    state={filter.state}
                    sounding={sounding}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pagination}
      </div>
      {bar}
    </div>
  );
}

function Words({ line }: { line: InfillLine }) {
  const marked = new Set(line.placeholders?.map((placeholder) => placeholder.word));
  return (
    <p className="max-w-[75ch] py-1 leading-5">
      {wordsOf(line.text).map((word, i) => (
        <span key={i}>
          {i > 0 && " "}
          {marked.has(i) ? <mark className="bg-primary/20 rounded-sm px-0.5 text-inherit">{word}</mark> : word}
        </span>
      ))}
    </p>
  );
}

/** Why a line cannot be infilled, or null. */
function blockedBy(line: InfillLine): string | null {
  if (!line.take) return "No take yet, so there is nothing to infill.";
  if (!line.placeholders) return "The take says other words than the line does now, so the word cannot be placed.";
  return null;
}

/** In a filter about bulk variants, the line opens with the ones the filter found. */
function Line({ line, state, sounding }: { line: InfillLine; state: InfillState; sounding: Sounding }) {
  const place = usePlace();
  const [open, setOpen] = useState(false);
  const [clips, setClips] = useState(line.clips);
  const listed = LISTED.has(state);
  const [variants, setVariants] = useState(listed ? line.variants.filter((each) => stateOf(each) === state) : line.variants);
  const [shown, setShown] = useState(listed);
  const blocked = blockedBy(line);
  const original: Sound | null = line.take && {
    src: withLang(place, `/api/quests/audio/${line.file}?v=${line.take.version}`),
    title: line.npcName,
    meta: "original",
    subtitle: line.text,
    downloadName: line.file.replace("/", "-"),
  };
  return (
    <>
      <tr className={cn("cat-tr", original && sounding.src === original.src && "cat-current")}>
        <td className="cat-cell-play">
          <Play sound={original} label={`${line.npcName}'s original take`} sounding={sounding} />
        </td>
        <td>
          <Words line={line} />
          {blocked && <p className="text-muted-foreground max-w-[75ch] text-xs">{blocked}</p>}
        </td>
        <td>
          <div className="py-1" title={line.lineId}>
            <span className="cat-two-top">{line.npcName}</span>
            <span className="cat-two-sub">{line.voice}</span>
            {line.questTitle && <span className="cat-two-sub">{line.questTitle}</span>}
          </div>
        </td>
        <td>
          <div className={CELL_LINE}>
            {!line.take ? (
              <StateWord tone="missing">No audio</StateWord>
            ) : blocked ? (
              <StateWord tone="skip">Not placed</StateWord>
            ) : variants.length > 0 ? (
              <button type="button" className="bs-btn bs-btn-text cat-act" aria-expanded={shown} onClick={() => setShown(!shown)}>
                {shown ? "Hide" : "Show"} {variants.length}
              </button>
            ) : clips.length > 0 ? (
              <StateWord tone="current">{clips.length === 1 ? "1 variant" : `${clips.length} variants`}</StateWord>
            ) : (
              <StateWord tone="skip">Not tried</StateWord>
            )}
          </div>
        </td>
        <td className="cat-cell-actions">
          {!blocked && (
            <span className="cat-actions">
              <button
                type="button"
                className="bs-btn cat-act"
                aria-expanded={open}
                aria-label={`${open ? "Close" : "Infill"} ${line.npcName}'s line`}
                onClick={() => setOpen(!open)}
              >
                {open ? "Close" : "Infill"}
              </button>
            </span>
          )}
        </td>
      </tr>
      {open && original && (
        <tr>
          <td />
          <td colSpan={4}>
            <Workbench line={line} original={original} sounding={sounding} onMade={(clip) => setClips((was) => [clip, ...was])} />
          </td>
        </tr>
      )}
      {shown &&
        variants.map((variant) => (
          <BulkVariant
            key={variant.id}
            line={line}
            variant={variant}
            sounding={sounding}
            onChange={(next) =>
              setVariants((was) => (was.some((each) => each.id === next.id) ? was.map((each) => (each.id === next.id ? next : each)) : [next, ...was]))
            }
          />
        ))}
      {clips.map((clip) => (
        <Variant key={clip.id} line={line} clip={clip} sounding={sounding} />
      ))}
    </>
  );
}

const stateOf = (variant: InfillVariant) => (variant.state === "made" && variant.flag ? "flagged" : variant.state);

const STATE_WORDS: Record<ReturnType<typeof stateOf>, { tone: "current" | "missing" | "stale" | "skip"; label: string }> = {
  waiting: { tone: "skip", label: "Waiting" },
  making: { tone: "skip", label: "Being made" },
  made: { tone: "skip", label: "To hear" },
  flagged: { tone: "stale", label: "Flagged" },
  approved: { tone: "current", label: "Approved" },
  rejected: { tone: "missing", label: "Rejected" },
  failed: { tone: "missing", label: "Failed" },
};

function BulkVariant({
  line,
  variant,
  sounding,
  onChange,
}: {
  line: InfillLine;
  variant: InfillVariant;
  sounding: Sounding;
  onChange: (next: InfillVariant) => void;
}) {
  const place = usePlace();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const says = [variant.race, variant.class].filter(Boolean).join(" ");
  const sound: Sound | null = variant.said === null ? null : {
    src: withLang(place, `/api/infill/variants/${variant.id}/audio`),
    title: line.npcName,
    meta: says,
    subtitle: variant.said,
    downloadName: `${says.replaceAll(" ", "-")}-${variant.id}.mp3`,
  };
  const { tone, label } = STATE_WORDS[stateOf(variant)];

  async function act(action: "approve" | "reject" | "again") {
    setSending(true);
    setError(null);
    try {
      onChange(await send<InfillVariant>(withLang(place, `/api/infill/variants/${variant.id}`), { body: { action } }));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSending(false);
    }
  }
  const button = (action: "approve" | "reject" | "again", text: string) => (
    <button type="button" className="bs-btn bs-btn-text cat-act" disabled={sending} aria-label={`${text}: ${says}`} onClick={() => void act(action)}>
      {text}
    </button>
  );
  return (
    <tr className={cn(sound && sounding.src === sound.src && "cat-current")}>
      <td className="cat-cell-play">
        <Play sound={sound} label={`${says} in ${line.npcName}'s line`} sounding={sounding} />
      </td>
      <td>
        <div className={CELL_LINE}>{says}</div>
        {(variant.flag || variant.error || error) && (
          <p className="text-muted-foreground max-w-[75ch] pb-1 text-xs">{error ?? variant.error ?? variant.flag}</p>
        )}
      </td>
      <td>
        <div className={CELL_LINE}>
          <StateWord tone={tone}>{label}</StateWord>
        </div>
      </td>
      <td colSpan={2} className="cat-cell-actions">
        <span className="cat-actions">
          {(variant.state === "made" || variant.state === "rejected") && button("approve", "Approve")}
          {(variant.state === "made" || variant.state === "approved") && button("reject", "Reject")}
          {variant.state !== "waiting" && variant.state !== "making" && button("again", "Make again")}
        </span>
      </td>
    </tr>
  );
}

function Variant({ line, clip, sounding }: { line: InfillLine; clip: InfillClip; sounding: Sounding }) {
  const place = usePlace();
  const says = [clip.race, clip.class].filter(Boolean).join(" ");
  const soundOf = (kind: "patched" | "raw", sha: string): Sound => ({
    src: withLang(place, `/api/infill/audio/${sha}`),
    title: line.npcName,
    meta: `${says}, ${kind}`,
    subtitle: clip.transcript,
    downloadName: `${says.replaceAll(" ", "-")}-${clip.id}-${kind}.mp3`,
  });
  const patched = soundOf("patched", clip.patchedSha256);
  const raw = soundOf("raw", clip.rawSha256);
  const rawOn = sounding.src === raw.src && sounding.playing;
  return (
    <tr className={cn((sounding.src === patched.src || sounding.src === raw.src) && "cat-current")}>
      <td className="cat-cell-play">
        <Play sound={patched} label={`${says}, attempt ${clip.id}`} sounding={sounding} />
      </td>
      <td>
        <div className={CELL_LINE}>{says}</div>
      </td>
      <td>
        <div className={cn(CELL_LINE, "text-muted-foreground text-xs tabular-nums")}>Attempt {clip.id}</div>
      </td>
      <td>
        <div className={CELL_LINE}>
          {clip.takeVersion !== line.take?.version && (
            <StateWord tone="stale" title="The line has a new take since this was made.">
              Outdated
            </StateWord>
          )}
        </div>
      </td>
      <td className="cat-cell-actions">
        <span className="cat-actions">
          <button
            type="button"
            className="bs-btn bs-btn-text cat-act"
            title="The whole clip as fish.audio returned it. The play button on the left keeps the original take and swaps only the word."
            aria-label={`${rawOn ? "Pause" : "Play"} ${says}, attempt ${clip.id}, as fish.audio returned it`}
            onClick={() => sounding.play(raw)}
          >
            {rawOn ? "Pause raw" : "Play raw"}
          </button>
        </span>
      </td>
    </tr>
  );
}

type Draft = { start: string; end: string };

const draftOf = (span: Span | null): Draft => ({ start: span?.start.toFixed(2) ?? "", end: span?.end.toFixed(2) ?? "" });

/** Null until both ends are numbers in order. */
function spanFrom({ start, end }: Draft): Span | null {
  const span = { start: Number(start), end: Number(end) };
  return start.trim() && end.trim() && span.start >= 0 && span.end > span.start ? span : null;
}

function Workbench({
  line,
  original,
  sounding,
  onMade,
}: {
  line: InfillLine;
  original: Sound;
  sounding: Sounding;
  onMade: (clip: InfillClip) => void;
}) {
  const place = usePlace();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [race, setRace] = useState<string>(RACES[0]);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);

  useEffect(() => {
    const abort = new AbortController();
    fetch(withLang(place, `/api/infill/spans?file=${encodeURIComponent(line.file)}`), { signal: abort.signal })
      .then((response) => answer<InfillSpans>(response))
      .then(({ spans }) => setDrafts(spans.map(draftOf)))
      .catch((caught) => {
        if (!abort.signal.aborted) setError(messageOf(caught));
      });
    // Leaving the page or closing the line stops a run after the clip already being paid for.
    return () => {
      abort.abort();
      stop.current = true;
    };
  }, [place, line.file]);

  const spans = drafts?.map(spanFrom) ?? [];
  const ready = drafts !== null && spans.every(Boolean);
  const both = line.kinds.length > 1;
  const kind: Kind = both ? "class" : line.kinds[0];
  const values = VALUES[kind];
  const readerFor = (value: string): Reader =>
    kind === "race" ? { race: value, class: null } : { race: both ? race : null, class: value };

  async function make(wanted: readonly string[]) {
    stop.current = false;
    setError(null);
    for (const [i, value] of wanted.entries()) {
      if (stop.current) break;
      setRunning(wanted.length > 1 ? `Making ${value}, ${i + 1} of ${wanted.length}…` : `Making ${value}…`);
      try {
        const body = { file: line.file, takeVersion: line.take!.version, ...readerFor(value), spans };
        onMade(await send<InfillClip>(withLang(place, "/api/infill"), { body }));
      } catch (caught) {
        setError(`${value}: ${messageOf(caught)}`);
        break;
      }
    }
    setRunning(null);
  }

  if (!drafts) return error ? <p role="alert" className="vo-bad text-[13px]">{error}</p> : <p role="status" className="vo-note">Finding the words…</p>;

  const words = wordsOf(line.text);
  return (
    <div className="space-y-3 pb-1 text-[13px]">
      {!line.take!.timed && <p>This take has no word times. Enter where each word starts and ends, with its “a” or “an”.</p>}
      {drafts.map((draft, i) => {
        const word = words[line.placeholders![i].word];
        const set = (patch: Partial<Draft>) => setDrafts(drafts.map((each, j) => (j === i ? { ...each, ...patch } : each)));
        const span = spans[i];
        return (
          <div key={i} className="flex flex-wrap items-center gap-2">
            <span>Replace “{word}” from</span>
            <input type="number" step="0.01" min="0" className={cn(FIELD, "!w-20")} aria-label={`Start of ${word}, seconds`} value={draft.start} onChange={(event) => set({ start: event.target.value })} />
            <span>to</span>
            <input type="number" step="0.01" min="0" className={cn(FIELD, "!w-20")} aria-label={`End of ${word}, seconds`} value={draft.end} onChange={(event) => set({ end: event.target.value })} />
            <span>seconds</span>
            <button type="button" className="bs-btn vo-sm vo-outline" disabled={!span} onClick={() => span && sounding.play({ ...original, span })}>
              Hear it
            </button>
          </div>
        );
      })}
      {both && (
        <label className="flex items-center gap-2">
          Race
          <select className={cn(FIELD, "!w-44")} value={race} onChange={(event) => setRace(event.target.value)}>
            {RACES.map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {values.map((value) => (
          <button key={value} type="button" className="bs-btn vo-sm vo-outline" disabled={!ready || running !== null} onClick={() => make([value])}>
            {value}
          </button>
        ))}
        <button type="button" className="bs-btn bs-btn-primary vo-sm" disabled={!ready || running !== null} onClick={() => make(values)}>
          Make all {values.length}
        </button>
      </div>
      <p className="vo-note flex min-h-7 items-center gap-2" aria-live="polite">
        {running ?? (line.costUsd !== null && `About ${usd(line.costUsd)} each at list price, if fish.audio bills the whole line.`)}
        {running && (
          <button type="button" className="bs-btn bs-btn-text vo-sm" onClick={() => (stop.current = true)}>
            Stop after this one
          </button>
        )}
      </p>
      {error && <p role="alert" className="vo-bad text-[13px]">{error}</p>}
    </div>
  );
}
