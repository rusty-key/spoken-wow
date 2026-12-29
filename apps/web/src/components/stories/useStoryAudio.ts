"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import type { PendingBatch } from "@/components/RegenerateDialog";
import { LIST_RATE, totals } from "@/lib/generation/billing";
import {
  clearDirty,
  fetchGenerationStatus,
  fetchQueue,
  queueBatch,
  type GenerationStatusResponse,
  type QueueSnapshot,
} from "@/lib/generation/client";
import { noApiKeyMessage } from "@/lib/no-api-key";
import type { Clip } from "@/lib/stories/types";

import { callStories } from "./client";

type Quote = { ids: string[]; characters: number; skipped: PendingBatch["skipped"] };

/**
 * A stored story's clips and the voicing of them. `version` is the stored one: a save moves which
 * clips there are and what they should say. `mayVoice` is false for whoever may only listen.
 */
export function useStoryAudio(id: string | null, version: number, mayVoice: boolean) {
  const place = usePlace();
  const words = useUiText().catalogue;
  const [clips, setClips] = useState<Clip[]>([]);
  const [read, setRead] = useState<"reading" | "read" | "failed">("reading");
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<GenerationStatusResponse | null>(null);
  const [quote, setQuote] = useState<(PendingBatch & { ids: string[] }) | null>(null);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [keyRequired, setKeyRequired] = useState<string | null>(null);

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

  useEffect(() => {
    if (!mayVoice) return;
    const controller = new AbortController();
    void fetchGenerationStatus(place, controller.signal).then(setStatus);
    return () => controller.abort();
  }, [mayVoice, place]);

  const cursor = useRef<string | null>(null);
  const adopt = useCallback(
    (snapshot: QueueSnapshot) => {
      cursor.current = snapshot.cursor;
      setQueue(snapshot);
      if (snapshot.finished.some((job) => job.source === "stories" && job.lineId.startsWith(`st:${id}:`))) void refresh();
    },
    [id, refresh],
  );
  useEffect(() => {
    if (!mayVoice) return;
    let timer: ReturnType<typeof setTimeout>;
    let active = false;
    const controller = new AbortController();
    async function poll() {
      const snapshot = await fetchQueue(place, cursor.current, controller.signal);
      if (controller.signal.aborted) return;
      // A dropped poll keeps the pace: the batch somebody is watching has not ended.
      if (snapshot) {
        active = snapshot.active;
        adopt(snapshot);
      }
      timer = setTimeout(poll, active ? 2_000 : 15_000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [adopt, mayVoice, place]);

  async function voice(clip: Clip) {
    setBusy((current) => new Set(current).add(clip.id));
    setErrors(({ [clip.id]: _gone, ...rest }) => rest);
    const answer = await callStories(place, "regenerate", "POST", { lineId: clip.id });
    if (answer.ok) await refresh();
    else {
      const needsKey = noApiKeyMessage(answer.status, answer);
      if (needsKey) setKeyRequired(needsKey);
      else setErrors((current) => ({ ...current, [clip.id]: answer.error }));
    }
    setBusy((current) => new Set([...current].filter((each) => each !== clip.id)));
  }

  const quoted = useRef(0);
  async function ask(label: string) {
    const request = ++quoted.current;
    setQuote({ label, estimate: null, ids: [] });
    const answer = await callStories<Quote>(place, "voicing", "POST", { ids: [id] });
    // Closed, or asked again, before the answer came.
    if (request !== quoted.current) return;
    if (!answer.ok) return setQuote({ label, estimate: null, ids: [], failed: true });
    const { ids, characters, skipped } = answer.data;
    const rate = status?.rate ?? { rate: LIST_RATE, samples: 0, modelId: null };
    setQuote({ label, ids, skipped, estimate: totals({ lines: ids.length, files: ids.length, characters }, rate) });
  }
  function forget() {
    quoted.current++;
    setQuote(null);
  }

  async function start() {
    if (!quote?.estimate) return;
    forget();
    setNote(null);
    const queued = await queueBatch({ source: "stories", lineIds: quote.ids }, quote.label, place);
    if (!queued) setNote(words.queueFailed);
    else if ("error" in queued) (queued.noKey ? setKeyRequired : setNote)(queued.error);
    else if (queued.skipped > 0) setNote(`${queued.skipped.toLocaleString()} already queued`);
    const snapshot = await fetchQueue(place, cursor.current);
    if (snapshot) adopt(snapshot);
  }

  async function accept(clip: Clip) {
    if (await clearDirty(place, "stories", [clip.file])) await refresh();
    else setErrors((current) => ({ ...current, [clip.id]: "Could not keep the take. Try again." }));
  }

  const running = new Set(queue?.running.filter((job) => job.source === "stories").map((job) => job.lineId));
  return {
    clips,
    read,
    errors,
    status,
    quote,
    queue,
    note,
    keyRequired,
    isBusy: (clip: Clip) => busy.has(clip.id) || running.has(clip.id),
    refresh,
    voice,
    ask,
    forget,
    start,
    accept,
    dropNote: () => setNote(null),
    dropKeyRequired: () => setKeyRequired(null),
  };
}

export type StoryAudio = ReturnType<typeof useStoryAudio>;
