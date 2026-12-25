"use client";

import { createContext, useContext, useMemo, useState } from "react";

import { useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";

export type Job = { label: string; slots: string[]; progress?: { done: number; total: number } };

export type Running = Job & { id: number };

export type JobHandle = {
  update: (change: Partial<Job>) => void;
  /** Says how it went in a toast; `error` makes it a failure. */
  end: (error?: string) => void;
};

export type Activity = {
  track: <T>(job: Job, work: () => Promise<T>) => Promise<T>;
  /** For a job that says its own outcome. */
  start: (job: Job) => JobHandle;
  /**
   * One step per item, one at a time, with the item's slot marked busy. A step that throws counts
   * as failed and the rest go on; the toast says how many failed.
   */
  each: <T>(label: string, items: T[], slotOf: (item: T) => string, step: (item: T, index: number) => Promise<void>) => Promise<void>;
};

/** Outside the workbench, as in a card's own tests, work runs untracked. */
export const ActivityContext = createContext<Activity>({
  track: (_job, work) => work(),
  start: () => ({ update: () => {}, end: () => {} }),
  each: async (_label, items, _slotOf, step) => {
    for (const [index, item] of items.entries()) await step(item, index).catch(() => {});
  },
});

export const useActivity = (): Activity => useContext(ActivityContext);

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const titleOf = (job: Job) => (job.slots.length === 1 ? `${job.label} · ${job.slots[0]}` : job.label);

let nextId = 0;

/**
 * Kept by the workbench rather than the card that started a job: folding a slot unmounts its
 * card, and the job would otherwise finish with nobody to say so.
 */
export function useJobs(): { running: Running[]; activity: Activity } {
  const toast = useToast();
  const t = useUiText().voiceDesign;
  const [running, setRunning] = useState<Running[]>([]);
  const activity = useMemo<Activity>(() => {
    const start = (job: Job): JobHandle => {
      const id = nextId++;
      setRunning((list) => [...list, { ...job, id }]);
      return {
        update: (change) => {
          setRunning((list) => list.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
        },
        end: (error) => {
          setRunning((list) => list.filter((entry) => entry.id !== id));
          toast({ tone: error ? "error" : "info", title: titleOf(job), detail: error ?? t.jobDone, sticky: true });
        },
      };
    };
    return {
      start,
      each: async (label, items, slotOf, step) => {
        const total = items.length;
        const job = start({ label, slots: [], progress: { done: 0, total } });
        let failed = 0;
        for (const [index, item] of items.entries()) {
          job.update({ slots: [slotOf(item)], progress: { done: index, total } });
          await step(item, index).catch(() => (failed += 1));
        }
        job.end(failed > 0 ? fill(t.jobsFailed, { n: failed, total }) : undefined);
      },
      track: async (job, work) => {
        const handle = start(job);
        try {
          const result = await work();
          handle.end();
          return result;
        } catch (err) {
          handle.end(errorText(err));
          throw err;
        }
      },
    };
  }, [toast, t]);
  return { running, activity };
}
