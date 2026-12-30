"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { clearDirty } from "@/lib/generation/client";
import { noApiKeyMessage } from "@/lib/no-api-key";
import type { Clip } from "@/lib/stories/types";

import { callStories } from "./client";
import { useStoryBatch } from "./useStoryBatch";

/**
 * A stored story's clips and the voicing of them. `version` is the stored one: a save moves which
 * clips there are and what they should say. `mayVoice` is false for whoever may only listen.
 */
export function useStoryAudio(id: string | null, version: number, mayVoice: boolean) {
  const place = usePlace();
  const [clips, setClips] = useState<Clip[]>([]);
  const [read, setRead] = useState<"reading" | "read" | "failed">("reading");
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Answers can land out of order, and an older one would undo a newer.
  const asked = useRef(0);
  const refresh = useCallback(async () => {
    // An archived story keeps its takes and has no clips.
    if (!id) return setClips([]);
    const request = ++asked.current;
    const answer = await callStories<{ clips: Clip[] }>(place, `${id}/clips`);
    if (request !== asked.current) return;
    if (answer.ok) setClips(answer.data.clips);
    setRead(answer.ok ? "read" : "failed");
  }, [id, place]);
  useEffect(() => {
    void refresh();
    return () => void asked.current++;
  }, [refresh, version]);

  const batch = useStoryBatch(
    mayVoice,
    useCallback((done: string[]) => {
      if (done.some((clip) => clip.startsWith(`st:${id}:`))) void refresh();
    }, [id, refresh]),
  );

  async function voice(clip: Clip) {
    setBusy((current) => new Set(current).add(clip.id));
    setErrors(({ [clip.id]: _gone, ...rest }) => rest);
    const answer = await callStories(place, "regenerate", "POST", { lineId: clip.id });
    if (answer.ok) await refresh();
    else {
      const needsKey = noApiKeyMessage(answer.status, answer);
      if (needsKey) batch.setKeyRequired(needsKey);
      else setErrors((current) => ({ ...current, [clip.id]: answer.error }));
    }
    setBusy((current) => new Set([...current].filter((each) => each !== clip.id)));
  }

  async function accept(clip: Clip) {
    if (await clearDirty(place, "stories", [clip.file])) await refresh();
    else setErrors((current) => ({ ...current, [clip.id]: "Could not keep the take. Try again." }));
  }

  const running = new Set(batch.queue?.running.filter((job) => job.source === "stories").map((job) => job.lineId));
  return {
    clips,
    read,
    errors,
    batch,
    isBusy: (clip: Clip) => busy.has(clip.id) || running.has(clip.id),
    refresh,
    voice,
    ask: (label: string) => batch.ask(label, [id!]),
    accept,
  };
}

export type StoryAudio = ReturnType<typeof useStoryAudio>;
