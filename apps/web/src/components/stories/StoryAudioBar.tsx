"use client";

import { CLIP_STATES } from "@/lib/stories/types";

import type { StoryAudio } from "./useStoryAudio";
import { STATE_WORDS } from "./words";

/** How much of the story is voiced, and the button that voices the rest. */
export function StoryAudioBar({ audio, mayVoice, unsaved, title }: { audio: StoryAudio; mayVoice: boolean; unsaved: boolean; title: string }) {
  const { clips, read } = audio;
  const count = Object.fromEntries(CLIP_STATES.map((state) => [state, clips.filter((clip) => clip.state === state).length]));
  const needed = count.outdated + count.missing;
  const rest = CLIP_STATES.filter((state) => state !== "ready" && count[state] > 0).map((state) => `${count[state]} ${STATE_WORDS[state].toLowerCase()}`);
  return (
    <section className="bs-panel flex flex-wrap items-center gap-3 p-3 text-sm" aria-label="Audio">
      <span role="status">
        {read === "reading"
          ? "Reading the audio…"
          : read === "failed"
            ? "Could not read where the audio stands."
            : clips.length === 0
              ? "Nothing to voice: no line is spoken, or no teller is switched on."
              : [`${count.ready} of ${clips.length} clips ready`, ...rest].join(", ")}
      </span>
      {mayVoice && needed > 0 && (
        <button
          type="button"
          className="bs-btn ml-auto"
          disabled={unsaved}
          title={unsaved ? "Save your changes first" : undefined}
          onClick={() => void audio.ask(`${needed} ${needed === 1 ? "clip" : "clips"} of ${title}`)}
        >
          Voice what is needed ({needed})…
        </button>
      )}
    </section>
  );
}
