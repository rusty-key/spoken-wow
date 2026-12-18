"use client";

import { ChevronRight, Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import type { Doneness } from "@/lib/voice-design/groups";

import type { Running } from "./activity";
import { donenessLabels } from "./StatusBadge";

/** Most urgent first: a race's dot shows the state of its slot that most needs a designer. */
const URGENCY: readonly Doneness[] = ["needs-work", "pending", "none", "good"];

export type IndexSlot = { name: string; doneness: Doneness; open: boolean };

export type RaceEntry = { race: string; label: string; slots: IndexSlot[] };

export const raceAnchor = (race: string) => `race-${race}`;

const slotAnchor = (slot: string) => `slot-${slot}`;

function Spinner({ label }: { label: string }) {
  return (
    <span className="vd-index-busy" title={label}>
      <Loader2 size={12} className="animate-spin" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** The race being read is marked, so the list also says where on the page the reader is. */
export default function VoiceIndex({
  races,
  running,
  onFold,
}: {
  races: RaceEntry[];
  running: Running[];
  onFold: (slots: string[], fold: boolean) => void;
}) {
  const t = useUiText().voiceDesign;
  const [current, setCurrent] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const label = donenessLabels(t);
  const busy = new Set(running.flatMap((job) => job.slots));

  const order = races.map((entry) => entry.race).join("\n");
  useEffect(() => {
    const names = order ? order.split("\n") : [];
    let frame = 0;
    // The race being read is the last whose heading has passed the top third of the window, or
    // the first race while none has: at the top of the page that is the one coming up.
    const update = () => {
      frame = 0;
      const line = window.innerHeight / 3;
      let reading = names[0] ?? null;
      for (const race of names) {
        const heading = document.getElementById(raceAnchor(race));
        if (heading && heading.getBoundingClientRect().top <= line) reading = race;
      }
      setCurrent(reading);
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

  // On a narrow screen the index is a strip wider than the window: keep the marked race on it.
  useEffect(() => {
    const strip = nav.current;
    const link = strip?.querySelector<HTMLElement>('.vd-index-race > .vd-index-row > [aria-current="location"]');
    if (!strip || !link || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2;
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
          const anyOpen = slots.some((slot) => slot.open);
          const raceBusy = slots.some((slot) => busy.has(slot.name));
          return (
            <li key={race} className="vd-index-race">
              <div className="vd-index-row">
                <button
                  type="button"
                  className="vd-fold-toggle vd-index-toggle"
                  aria-expanded={anyOpen}
                  aria-label={fill(anyOpen ? t.foldVoicesOf : t.unfoldVoicesOf, { race: name })}
                  title={fill(anyOpen ? t.foldVoicesOf : t.unfoldVoicesOf, { race: name })}
                  onClick={() => onFold(slots.map((slot) => slot.name), anyOpen)}
                >
                  <ChevronRight className="vd-chevron" size={14} aria-hidden="true" />
                </button>
                <a href={`#${raceAnchor(race)}`} className="vd-index-link" aria-current={current === race ? "location" : undefined}>
                  <span className="vd-index-dot" data-status={worst} aria-hidden="true" />
                  <span className="vd-index-name">{name}</span>
                  <span className="sr-only">{label[worst]}</span>
                  {raceBusy ? <Spinner label={t.busyStatus} /> : null}
                  <span className="vd-index-count">{slots.length}</span>
                </a>
              </div>
              <ul className="vd-index-slots">
                {slots.map((slot) => (
                  <li key={slot.name} className="vd-index-row">
                    <button
                      type="button"
                      className="vd-fold-toggle vd-index-toggle"
                      aria-expanded={slot.open}
                      aria-label={fill(slot.open ? t.foldVoice : t.unfoldVoice, { slot: slot.name })}
                      title={fill(slot.open ? t.foldVoice : t.unfoldVoice, { slot: slot.name })}
                      onClick={() => onFold([slot.name], slot.open)}
                    >
                      <ChevronRight className="vd-chevron" size={14} aria-hidden="true" />
                    </button>
                    {/* A voice looked for is a voice to work on, so going to it opens it. */}
                    <a href={`#${slotAnchor(slot.name)}`} className="vd-index-link vd-index-slot" onClick={() => onFold([slot.name], false)}>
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
}
