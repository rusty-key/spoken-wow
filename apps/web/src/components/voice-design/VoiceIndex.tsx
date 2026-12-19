"use client";

import { ChevronRight, Loader2 } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import type { Doneness } from "@/lib/voice-design/groups";

import type { Running } from "./activity";
import { donenessLabels } from "./StatusBadge";

/** Most urgent first: a race's dot shows the state of its slot that most needs a designer. */
const URGENCY: readonly Doneness[] = ["needs-work", "pending", "none", "good"];

export type IndexSlot = { name: string; doneness: Doneness };

export type RaceEntry = { race: string; label: string; slots: IndexSlot[] };

export const raceAnchor = (race: string) => `race-${race}`;

export const slotAnchor = (slot: string) => `slot-${slot}`;

function Spinner({ label }: { label: string }) {
  return (
    <span className="vd-index-busy" title={label}>
      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function FoldToggle({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className="vd-fold-toggle vd-index-toggle" aria-expanded={open} aria-label={label} title={label} onClick={onClick}>
      <ChevronRight className="vd-chevron" size={14} aria-hidden="true" />
    </button>
  );
}

type Reading = { race: string | null; slot: string | null };

/**
 * The race and voice being read are marked, so the list also says where on the page the reader
 * is. A race folded here is folded on the page too: the list mirrors it.
 */
export default memo(function VoiceIndex({
  races,
  running,
  folded,
  onToggleRace,
  onOpen,
}: {
  races: RaceEntry[];
  running: Running[];
  folded: ReadonlySet<string>;
  onToggleRace: (race: string, fold: boolean) => void;
  onOpen: (slot: string) => void;
}) {
  const t = useUiText().voiceDesign;
  const [current, setCurrent] = useState<Reading>({ race: null, slot: null });
  const nav = useRef<HTMLElement>(null);
  const label = donenessLabels(t);
  const busy = new Set(running.flatMap((job) => job.slots));

  // A folded race's voices are not on the page, so they cannot be the one being read.
  const order = races.map((entry) => [entry.race, ...(folded.has(entry.race) ? [] : entry.slots.map((slot) => slot.name))].join("\t")).join("\n");
  useEffect(() => {
    const entries = order ? order.split("\n").map((line) => line.split("\t")) : [];
    let frame = 0;
    // What is being read is the last heading to pass the top third of the window, or the first
    // race while none has: at the top of the page that is the one coming up.
    const update = () => {
      frame = 0;
      const line = window.innerHeight / 3;
      const passed = (id: string) => {
        const element = document.getElementById(id);
        return element !== null && element.getBoundingClientRect().top <= line;
      };
      let reading: Reading = { race: entries[0]?.[0] ?? null, slot: null };
      for (const [race, ...slots] of entries) {
        if (!passed(raceAnchor(race))) break;
        reading = { race, slot: null };
        for (const slot of slots) {
          if (!passed(slotAnchor(slot))) break;
          reading = { race, slot };
        }
      }
      setCurrent((was) => (was.race === reading.race && was.slot === reading.slot ? was : reading));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [order]);

  // The index scrolls on its own, as a strip wider than a narrow window or a rail taller than a
  // wide one: keep what is marked on it.
  useEffect(() => {
    const index = nav.current;
    const race = index?.querySelector<HTMLElement>('.vd-index-race > .vd-index-row > [aria-current="location"]');
    if (!index || !race) return;
    if (index.scrollWidth > index.clientWidth) {
      index.scrollLeft = race.offsetLeft - (index.clientWidth - race.offsetWidth) / 2;
      return;
    }
    const link = index.querySelector<HTMLElement>('.vd-index-slot[aria-current="location"]') ?? race;
    const top = link.getBoundingClientRect().top - index.getBoundingClientRect().top;
    if (top < 0 || top + link.offsetHeight > index.clientHeight) index.scrollTop += top - (index.clientHeight - link.offsetHeight) / 2;
  }, [current]);

  if (races.length === 0 && running.length === 0) return null;
  return (
    <nav ref={nav} className="vd-index" aria-label={t.voiceIndex}>
      {running.length > 0 ? (
        <section className="vd-jobs" aria-label={t.jobsRunning}>
          <p className="vd-jobs-title">
            {t.jobsRunning} <span className="vd-index-count">{running.length}</span>
          </p>
          <ul className="vd-jobs-list">
            {running.map((job) => (
              <li key={job.id} className="vd-job">
                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                <span className="vd-job-label">
                  {job.label}
                  {job.slots.length === 1 ? <span className="vd-job-slot">{job.slots[0]}</span> : null}
                </span>
                {job.progress ? (
                  <span className="vd-index-count">
                    {job.progress.done}/{job.progress.total}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <ul className="vd-index-list">
        {races.map(({ race, label: name, slots }) => {
          const worst = URGENCY.find((state) => slots.some((slot) => slot.doneness === state)) ?? "none";
          const open = !folded.has(race);
          const raceBusy = slots.some((slot) => busy.has(slot.name));
          return (
            <li key={race} className="vd-index-race">
              <div className="vd-index-row">
                <FoldToggle
                  open={open}
                  label={fill(open ? t.foldVoicesOf : t.unfoldVoicesOf, { race: name })}
                  onClick={() => onToggleRace(race, open)}
                />
                <a href={`#${raceAnchor(race)}`} className="vd-index-link" aria-current={current.race === race ? "location" : undefined}>
                  <span className="vd-index-dot" data-status={worst} aria-hidden="true" />
                  <span className="vd-index-name">{name}</span>
                  <span className="sr-only">{label[worst]}</span>
                  {raceBusy ? <Spinner label={t.busyStatus} /> : null}
                  <span className="vd-index-count">{slots.length}</span>
                </a>
              </div>
              <ul className="vd-index-slots" hidden={!open}>
                {slots.map((slot) => (
                  <li key={slot.name} className="vd-index-row">
                    {/* A voice looked for is a voice to work on, so going to it opens it. */}
                    <a
                      href={`#${slotAnchor(slot.name)}`}
                      className="vd-index-link vd-index-slot"
                      aria-current={current.slot === slot.name ? "location" : undefined}
                      onClick={() => onOpen(slot.name)}
                    >
                      <span className="vd-index-dot" data-status={slot.doneness} aria-hidden="true" />
                      <span className="vd-index-name">{slot.name}</span>
                      <span className="sr-only">{label[slot.doneness]}</span>
                      {busy.has(slot.name) ? <Spinner label={t.busyStatus} /> : null}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </nav>
  );
});
