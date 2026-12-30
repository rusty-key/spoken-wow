"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import type { PendingBatch } from "@/components/RegenerateDialog";
import { useUiText } from "@/components/UiTextProvider";
import { LIST_RATE, totals } from "@/lib/generation/billing";
import { fetchGenerationStatus, fetchQueue, queueBatch, type GenerationStatusResponse, type QueueSnapshot } from "@/lib/generation/client";

import { callStories } from "./client";

type Quote = { ids: string[]; characters: number; skipped: PendingBatch["skipped"] };

/**
 * Quoting and queueing what stories need voiced, and watching the queue. `onVoiced` gets the clip
 * ids the queue has finished, of any story, and has to be stable: the poll restarts with it.
 */
export function useStoryBatch(mayVoice: boolean, onVoiced: (clips: string[]) => void) {
  const place = usePlace();
  const words = useUiText().catalogue;
  const [status, setStatus] = useState<GenerationStatusResponse | null>(null);
  const [quote, setQuote] = useState<(PendingBatch & { ids: string[] }) | null>(null);
  const [queue, setQueue] = useState<QueueSnapshot | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [keyRequired, setKeyRequired] = useState<string | null>(null);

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
      const lines = snapshot.finished.filter((job) => job.source === "stories").map((job) => job.lineId);
      if (lines.length > 0) onVoiced(lines);
    },
    [onVoiced],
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

  const quoted = useRef(0);
  async function ask(label: string, stories: string[]) {
    const request = ++quoted.current;
    setQuote({ label, estimate: null, ids: [] });
    const answer = await callStories<Quote>(place, "voicing", "POST", { ids: stories });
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

  return {
    status,
    quote,
    queue,
    note,
    keyRequired,
    ask,
    forget,
    start,
    dropNote: () => setNote(null),
    setKeyRequired,
  };
}

export type StoryBatch = ReturnType<typeof useStoryBatch>;
