"use client";

import { useEffect, useRef, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import type { Doneness } from "@/lib/voice-design/groups";

/** Most urgent first: a race's dot shows the state of its slot that most needs a designer. */
const URGENCY: readonly Doneness[] = ["needs-work", "pending", "none", "good"];

export type RaceEntry = { race: string; label: string; states: Doneness[] };

export const raceAnchor = (race: string) => `race-${race}`;

/** The race being read is marked, so the list also says where on the page the reader is. */
export default function RaceIndex({ races }: { races: RaceEntry[] }) {
  const t = useUiText().voiceDesign;
  const [current, setCurrent] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const label: Record<Doneness, string> = {
    none: t.statusNone,
    pending: t.statusPending,
    "needs-work": t.statusNeedsWork,
    good: t.statusGood,
  };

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
    const link = strip?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!strip || !link || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = link.offsetLeft - (strip.clientWidth - link.offsetWidth) / 2;
  }, [current]);

  if (races.length < 2) return null;
  return (
    <nav ref={nav} className="vd-index" aria-label={t.raceIndex}>
      <ul className="vd-index-list">
        {races.map(({ race, label: name, states }) => {
          const worst = URGENCY.find((state) => states.includes(state)) ?? "none";
          return (
            <li key={race}>
              <a href={`#${raceAnchor(race)}`} className="vd-index-link" aria-current={current === race ? "location" : undefined}>
                <span className="vd-index-dot" data-status={worst} aria-hidden="true" />
                <span className="vd-index-name">{name}</span>
                <span className="sr-only">{label[worst]}</span>
                <span className="vd-index-count">{states.length}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
