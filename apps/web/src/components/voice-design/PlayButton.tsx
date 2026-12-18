"use client";

import { Check, Copy, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { cn } from "@/lib/utils";

import { usePlayer, type Playing } from "./context";

/** Pressed again while its clip plays, pauses it. `live` marks a clip from outside the design. */
export default function PlayButton({ clip, live, title, children }: { clip: Playing; live?: boolean; title?: string; children: ReactNode }) {
  const { play, isPlaying } = usePlayer();
  const on = isPlaying(clip.src);
  const Icon = on ? Pause : Play;
  return (
    <button type="button" className={cn("vd-play", live && "vd-play-live", on && "vd-play-on")} title={title} aria-pressed={on} onClick={() => play(clip)}>
      <Icon size={13} aria-hidden="true" />
      {children}
    </button>
  );
}

export function ReferenceClip({ slot }: { slot: { name: string; reference: string | null; referenceText: string | null } }) {
  const t = useUiText().voiceDesign;
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(reset.current), []);
  if (!slot.reference) {
    return (
      <span className="vd-muted" title={t.gameClipNote}>
        {t.noGameReference}
      </span>
    );
  }
  const text = slot.referenceText;
  const play = (
    <PlayButton clip={{ src: slot.reference, title: slot.name, meta: t.gameReference, subtitle: text ?? t.gameClipNote }} live title={t.gameClipNote}>
      {t.gameReference}
    </PlayButton>
  );
  if (!text) return play;
  return (
    <span className="vd-compare-take">
      {play}
      <button
        type="button"
        className="vd-play vd-play-live vd-compare-pick"
        aria-label={t.copyReferenceText}
        title={copied ? t.copied : `${t.copyReferenceText}: ${text}`}
        onClick={() =>
          // No clipboard off https or localhost; the tooltip holds the text to select by hand.
          void navigator.clipboard
            ?.writeText(text)
            .then(() => {
              setCopied(true);
              clearTimeout(reset.current);
              reset.current = setTimeout(() => setCopied(false), 1500);
            })
            .catch(() => {})
        }
      >
        {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      </button>
    </span>
  );
}
