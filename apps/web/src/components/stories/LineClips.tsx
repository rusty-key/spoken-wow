"use client";

import { Loader2, Pause, Play } from "lucide-react";
import { useState } from "react";

import { StateWord, type StateTone } from "@/components/catalogue/RowParts";
import TakeSelector from "@/components/TakeSelector";
import { useUiText } from "@/components/UiTextProvider";
import type { Clip, ClipState } from "@/lib/stories/types";
import { cn } from "@/lib/utils";

import type { StoryAudio } from "./useStoryAudio";
import { STATE_WORDS, tellerName } from "./words";

const TONES: Record<ClipState, StateTone> = { ready: "current", outdated: "stale", missing: "missing", "no-voice": "skip" };

export type Voicing = {
  audio: StoryAudio;
  /** False for whoever may only listen. */
  mayVoice: boolean;
  /** The text on the page is not the stored one, which is what would be voiced. */
  unsaved: boolean;
  /** The clip that is sounding. */
  playing: string | null;
  onPlay: (clip: Clip) => void;
};

/** A line's clips, one button per teller. A click opens that clip's controls under them. */
export function LineClips({ clips, name, voicing }: { clips: Clip[]; name: string; voicing: Voicing }) {
  const facets = useUiText().catalogue.facets;
  const [opened, setOpened] = useState<string | null>(null);
  const { audio, mayVoice, unsaved, playing, onPlay } = voicing;
  const open = clips.find((clip) => clip.teller === opened);
  if (clips.length === 0) return null;

  return (
    <div className="grid gap-1 sm:pl-26">
      <div role="group" aria-label={`Audio of ${name}`} className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {clips.map((clip) => {
          const busy = audio.isBusy(clip);
          return (
            <button
              key={clip.id}
              type="button"
              aria-expanded={clip === open}
              title={`${tellerName(clip.teller, facets)}: ${STATE_WORDS[clip.state].toLowerCase()}`}
              className={cn("cursor-pointer rounded-sm hover:underline", clip === open && "underline")}
              onClick={() => setOpened(clip === open ? null : clip.teller)}
            >
              <StateWord tone={audio.errors[clip.id] ? "error" : TONES[clip.state]}>
                {tellerName(clip.teller, facets)}
                {busy && <Loader2 className="ml-1 inline size-3 animate-spin" aria-label="voicing" />}
              </StateWord>
            </button>
          );
        })}
      </div>
      {open && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {open.version !== null && (
            <button type="button" className="bs-btn" onClick={() => onPlay(open)}>
              {playing === open.id ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
              {playing === open.id ? "Pause" : "Play"}
            </button>
          )}
          {mayVoice && open.state !== "no-voice" && (
            <button
              type="button"
              className="bs-btn"
              disabled={unsaved || audio.isBusy(open)}
              title={unsaved ? "Save your changes first" : undefined}
              onClick={() => void audio.voice(open)}
            >
              {audio.isBusy(open) ? "Voicing…" : open.version === null ? "Voice it" : "Voice again"}
            </button>
          )}
          <span className="text-muted-foreground">
            {tellerName(open.teller, facets)}: {STATE_WORDS[open.state].toLowerCase()}
          </span>
          <TakeSelector
            key={open.file}
            source="stories"
            file={open.file}
            version={open.version}
            takes={open.takes}
            canRestore={mayVoice}
            onRestored={() => void audio.refresh()}
          />
          {open.dirty && (
            <span className="text-amber-300">
              A pronunciation changed since.
              {mayVoice && (
                <button type="button" className="ml-1 cursor-pointer underline" onClick={() => void audio.accept(open)}>
                  Keep this take
                </button>
              )}
            </span>
          )}
          {audio.errors[open.id] && (
            <span role="alert" className="text-destructive">
              {audio.errors[open.id]}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
