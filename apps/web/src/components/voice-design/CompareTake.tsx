"use client";

import { Check, ChevronDown, Loader2 } from "lucide-react";
import { useState } from "react";

import { when } from "@/components/TakeSelector";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUiText } from "@/components/UiTextProvider";
import { withLang, type Place } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
// Type-only, so the store's server-only guard never reaches the bundle.
import type { Take } from "@/lib/takes/store";

import ErrorText from "./ErrorText";
import PlayButton from "./PlayButton";
import { send, useWorkbenchPlace } from "./context";

type Row = Pick<Take, "version" | "isCurrent" | "createdAt" | "createdByName">;

type Words = ReturnType<typeof useUiText>["voiceDesign"];

export const takeLabel = (t: Words, take: number | null): string => (take === null ? t.liveTake : fill(t.takeN, { n: take }));

const takeAudioUrl = (place: Place, lineId: string, version: number) =>
  withLang(place, `/api/voices/design/takes/audio?${new URLSearchParams({ line: lineId, version: String(version) })}`);

/** `take` is the version of the line's takes picked to compare with, or null for the live take. */
export default function CompareTake({
  lineId,
  live,
  take,
  title,
  subtitle,
  canPick,
  disabled,
  onPick,
}: {
  lineId: string;
  live: string;
  take: number | null;
  title: string;
  subtitle: string;
  canPick: boolean;
  /** While a comparison runs, so its answer is never shown under another take. */
  disabled: boolean;
  onPick: (take: number | null) => void;
}) {
  const t = useUiText().voiceDesign;
  const place = useWorkbenchPlace();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const label = takeLabel(t, take);

  async function load() {
    setError(null);
    try {
      const { takes } = await send<{ takes: Row[] }>(withLang(place, `/api/voices/design/takes?${new URLSearchParams({ line: lineId })}`), { method: "GET" });
      setList(takes);
    } catch (err) {
      setList(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const play = (
    <PlayButton clip={{ src: take === null ? live : takeAudioUrl(place, lineId, take), title, meta: `${label} · ${lineId}`, subtitle }} live>
      {label}
    </PlayButton>
  );
  if (!canPick) return play;

  return (
    <span className="vd-compare-take">
      {play}
      <Popover
        open={open}
        onOpenChange={(on) => {
          setOpen(on);
          // Read on every opening: a line can be voiced again on another page meanwhile.
          if (on) void load();
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className="vd-play vd-play-live vd-compare-pick" disabled={disabled} aria-label={t.compareWith} title={t.compareWith}>
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" side="top" className="vd-more-menu vd-take-menu">
          {error ? <ErrorText message={error} /> : null}
          {list === null && !error ? <Loader2 size={14} className="animate-spin" aria-label={t.takesLoading} /> : null}
          {list?.map((row) => {
            const chosen = take === null ? row.isCurrent : take === row.version;
            return (
              <button
                key={row.version}
                type="button"
                aria-pressed={chosen}
                onClick={() => {
                  setOpen(false);
                  onPick(row.isCurrent ? null : row.version);
                }}
              >
                <Check size={14} aria-hidden="true" style={{ visibility: chosen ? "visible" : "hidden" }} />
                <span>
                  {takeLabel(t, row.version)}
                  <span className="vd-menu-cost">
                    {[row.isCurrent ? t.liveTake : null, when(row.createdAt), row.createdByName].filter(Boolean).join(" · ")}
                  </span>
                </span>
              </button>
            );
          })}
        </PopoverContent>
      </Popover>
    </span>
  );
}
