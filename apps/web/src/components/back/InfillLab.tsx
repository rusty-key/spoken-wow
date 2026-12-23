"use client";

import { useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { usd } from "@/lib/generation/money";
import type { InfillClip, InfillFilter, InfillLine, InfillPage, InfillSpans } from "@/lib/infill/types";
import { CLASSES, RACES, type Kind, type Reader, type Span } from "@/lib/infill/words";
import { withLang } from "@/lib/lang";

const VALUES: Record<Kind, readonly string[]> = { race: RACES, class: CLASSES };
const SELECT = "border-input bg-background h-8 rounded-lg border px-2 text-sm";

async function answer<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error ?? `The site answered ${response.status}.`);
  return body as T;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One clip at a time: starting a variant stops the one it is compared with. */
function pauseOthers(event: React.SyntheticEvent<HTMLElement>) {
  const playing = event.target;
  for (const each of event.currentTarget.querySelectorAll("audio")) if (each !== playing) each.pause();
}

export default function InfillLab({ initial }: { initial: InfillPage }) {
  const place = usePlace();
  const [found, setFound] = useState(initial);
  const [filter, setFilter] = useState<InfillFilter>({ kind: "any", state: "any", q: "", page: 1 });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const first = useRef(true);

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
  }, [filter, place]);

  const narrow = (patch: Partial<InfillFilter>) => setFilter({ ...filter, page: 1, ...patch });

  return (
    <section className="space-y-4" onPlayCapture={pauseOthers}>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Token" className={SELECT} value={filter.kind} onChange={(event) => narrow({ kind: event.target.value as InfillFilter["kind"] })}>
          <option value="any">$r and $c</option>
          <option value="race">$r, race</option>
          <option value="class">$c, class</option>
        </select>
        <select aria-label="Results" className={SELECT} value={filter.state} onChange={(event) => narrow({ state: event.target.value as InfillFilter["state"] })}>
          <option value="any">All lines</option>
          <option value="untried">Not tried</option>
          <option value="tried">Has results</option>
        </select>
        <Input type="search" aria-label="Search" placeholder="Search text, NPC, voice or quest" className="max-w-xs" value={filter.q} onChange={(event) => narrow({ q: event.target.value })} />
        <span className="text-muted-foreground text-sm" aria-live="polite">
          {loading ? "Loading…" : `${found.total} ${found.total === 1 ? "line" : "lines"}`}
        </span>
      </div>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
      {found.lines.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-sm">No line matches.</p>
      ) : (
        <ul className="divide-y border-y">
          {found.lines.map((line) => (
            <Line key={`${line.file}:${line.take?.version ?? 0}`} line={line} />
          ))}
        </ul>
      )}
      {found.pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={loading || found.page <= 1} onClick={() => setFilter({ ...filter, page: found.page - 1 })}>
            Previous
          </Button>
          <span>
            Page {found.page} of {found.pages}
          </span>
          <Button variant="outline" size="sm" disabled={loading || found.page >= found.pages} onClick={() => setFilter({ ...filter, page: found.page + 1 })}>
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

function Words({ line }: { line: InfillLine }) {
  const marked = new Set(line.placeholders?.map((placeholder) => placeholder.word));
  return (
    <p className="max-w-[75ch] text-sm">
      {line.text.split(/\s+/).filter(Boolean).map((word, i) => (
        <span key={i}>
          {i > 0 && " "}
          {marked.has(i) ? <mark>{word}</mark> : word}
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

function Line({ line }: { line: InfillLine }) {
  const place = usePlace();
  const [open, setOpen] = useState(line.clips.length > 0);
  const [clips, setClips] = useState(line.clips);
  const blocked = blockedBy(line);
  return (
    <li className="space-y-2 py-4">
      <p className="text-muted-foreground text-xs">
        {[line.npcName, line.voice, line.questTitle, line.lineId].filter(Boolean).join(" · ")}
      </p>
      <Words line={line} />
      {blocked ? (
        <p className="text-muted-foreground text-sm">{blocked}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <audio controls preload="none" aria-label="Original take" className="h-9 max-w-full" src={withLang(place, `/api/quests/audio/${line.file}?v=${line.take!.version}`)} />
            <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? "Close" : "Infill"}
            </Button>
          </div>
          {open && <Workbench line={line} onMade={(clip) => setClips((was) => [clip, ...was])} />}
        </>
      )}
      {clips.length > 0 && <Clips clips={clips} live={line.take?.version ?? null} />}
    </li>
  );
}

type Draft = { start: string; end: string };

const draftOf = (span: Span | null): Draft => ({ start: span?.start.toFixed(2) ?? "", end: span?.end.toFixed(2) ?? "" });

/** Null until both ends are numbers in order. */
function spanFrom({ start, end }: Draft): Span | null {
  const span = { start: Number(start), end: Number(end) };
  return start.trim() && end.trim() && span.start >= 0 && span.end > span.start ? span : null;
}

function Workbench({ line, onMade }: { line: InfillLine; onMade: (clip: InfillClip) => void }) {
  const place = usePlace();
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [race, setRace] = useState<string>(RACES[0]);
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const preview = useRef<HTMLAudioElement>(null);
  const until = useRef(0);

  useEffect(() => {
    const abort = new AbortController();
    fetch(withLang(place, `/api/infill/spans?file=${encodeURIComponent(line.file)}`), { signal: abort.signal })
      .then((response) => answer<InfillSpans>(response))
      .then(({ spans }) => setDrafts(spans.map(draftOf)))
      .catch((caught) => {
        if (!abort.signal.aborted) setError(messageOf(caught));
      });
    // Leaving the page or closing the line stops a run after the clip already being paid for.
    stop.current = false;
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
        const response = await fetch(withLang(place, "/api/infill"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file: line.file, takeVersion: line.take!.version, ...readerFor(value), spans }),
        });
        onMade(await answer<InfillClip>(response));
      } catch (caught) {
        setError(`${value}: ${messageOf(caught)}`);
        break;
      }
    }
    setRunning(null);
  }

  function hear(span: Span) {
    const player = preview.current;
    if (!player) return;
    until.current = span.end;
    player.currentTime = span.start;
    void player.play().catch(() => setError("The original could not be played."));
  }

  if (!drafts) return error ? <p role="alert" className="text-destructive text-sm">{error}</p> : <p className="text-muted-foreground text-sm">Finding the words…</p>;

  const words = line.text.split(/\s+/).filter(Boolean);
  return (
    <div className="bg-muted/40 space-y-3 rounded-lg p-3">
      <audio
        ref={preview}
        preload="auto"
        src={withLang(place, `/api/quests/audio/${line.file}?v=${line.take!.version}`)}
        onTimeUpdate={(event) => {
          if (event.currentTarget.currentTime >= until.current) event.currentTarget.pause();
        }}
      />
      {!line.take!.timed && <p className="text-sm">This take has no word times. Enter where each word starts and ends, with its “a” or “an”.</p>}
      {drafts.map((draft, i) => {
        const word = words[line.placeholders![i].word];
        const set = (patch: Partial<Draft>) => setDrafts(drafts.map((each, j) => (j === i ? { ...each, ...patch } : each)));
        const span = spans[i];
        return (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <span>Replace “{word}” from</span>
            <Input type="number" step="0.01" min="0" className="w-24" aria-label={`Start of ${word}, seconds`} value={draft.start} onChange={(event) => set({ start: event.target.value })} />
            <span>to</span>
            <Input type="number" step="0.01" min="0" className="w-24" aria-label={`End of ${word}, seconds`} value={draft.end} onChange={(event) => set({ end: event.target.value })} />
            <span>seconds</span>
            <Button variant="outline" size="sm" disabled={!span} onClick={() => span && hear(span)}>
              Hear it
            </Button>
          </div>
        );
      })}
      {both && (
        <label className="flex items-center gap-2 text-sm">
          Race
          <select className={SELECT} value={race} onChange={(event) => setRace(event.target.value)}>
            {RACES.map((each) => (
              <option key={each}>{each}</option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {values.map((value) => (
          <Button key={value} variant="outline" size="sm" disabled={!ready || running !== null} onClick={() => make([value])}>
            {value}
          </Button>
        ))}
        <Button size="sm" disabled={!ready || running !== null} onClick={() => make(values)}>
          All {values.length}
        </Button>
      </div>
      <p className="text-muted-foreground flex items-center gap-2 text-sm" aria-live="polite">
        {running ?? (line.costUsd !== null && `About ${usd(line.costUsd)} each at list price, if fish.audio bills the whole line.`)}
        {running && (
          <Button variant="ghost" size="sm" onClick={() => (stop.current = true)}>
            Stop after this one
          </Button>
        )}
      </p>
      {error && <p role="alert" className="text-destructive text-sm">{error}</p>}
    </div>
  );
}

function Clips({ clips, live }: { clips: InfillClip[]; live: number | null }) {
  const place = usePlace();
  const src = (sha: string) => withLang(place, `/api/infill/audio/${sha}`);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground text-left align-top">
            <th className="py-1 pr-3 font-normal">Says</th>
            <th className="py-1 pr-3 font-normal">Patched: only the word is new</th>
            <th className="py-1 font-normal">Raw: fish.audio&apos;s whole clip</th>
          </tr>
        </thead>
        <tbody>
          {clips.map((clip) => {
            const says = [clip.race, clip.class].filter(Boolean).join(" ");
            return (
              <tr key={clip.id} className="align-top">
                <td className="py-1 pr-3">
                  {says}
                  <span className="text-muted-foreground block text-xs">
                    {clip.takeVersion === live ? `Attempt ${clip.id}` : "Outdated: the line has a new take"}
                  </span>
                </td>
                <td className="py-1 pr-3">
                  <audio controls preload="none" aria-label={`${says}, patched`} className="h-9" src={src(clip.patchedSha256)} />
                </td>
                <td className="py-1">
                  <audio controls preload="none" aria-label={`${says}, raw`} className="h-9" src={src(clip.rawSha256)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
