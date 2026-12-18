"use client";

import { createContext, useContext, useMemo, useRef, useState } from "react";

import { useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";

export type Job = { label: string; slots: string[]; progress?: { done: number; total: number } };

export type Running = Job & { id: number };

export type JobHandle = {
  update: (change: Partial<Job>) => void;
  /** Says how it went in a toast; `error` makes it a failure. */
  end: (error?: string) => void;
};

export type Activity = {
  track: <T>(job: Job, work: () => Promise<T>) => Promise<T>;
  /** For a job of many steps, which reports its own progress. */
  start: (job: Job) => JobHandle;
};

/** Outside the workbench, as in a card's own tests, work runs untracked. */
export const ActivityContext = createContext<Activity>({
  track: (_job, work) => work(),
  start: () => ({ update: () => {}, end: () => {} }),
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
  const done = useRef(t.jobDone);
  done.current = t.jobDone;
  const [running, setRunning] = useState<Running[]>([]);
  const activity = useMemo<Activity>(() => {
    const start = (job: Job): JobHandle => {
      const id = nextId++;
      let current = job;
      setRunning((list) => [...list, { ...job, id }]);
      return {
        update: (change) => {
          current = { ...current, ...change };
          setRunning((list) => list.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
        },
        end: (error) => {
          setRunning((list) => list.filter((entry) => entry.id !== id));
          toast({ tone: error ? "error" : "info", title: titleOf(current), detail: error ?? done.current });
        },
      };
    };
    return {
      start,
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
  }, [toast]);
  return { running, activity };
}
