"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { send } from "@/components/voice-design/context";
import { usd } from "@/lib/generation/money";
import type { InfillRun } from "@/lib/infill/types";
import { withLang } from "@/lib/lang";

type Action = "measure" | "trial" | "generate" | "pause" | "resume" | "cancel" | "approve";

const POLL_MS = 4000;
/** Past this the packs grow more than was agreed (docs/quests/README.md). */
const MOST_GROWTH = 0.2;

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const megabytes = (bytes: number) => `${Math.round(bytes / 1e6).toLocaleString()} MB`;

/** The bulk run over every line. `onSettled` is called when variants were made or decided. */
export default function InfillRunPanel({ onSettled }: { onSettled: () => void }) {
  const place = usePlace();
  const url = withLang(place, "/api/infill/run");
  const [run, setRun] = useState<InfillRun | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState<Action | null>(null);
  const [confirming, setConfirming] = useState<Action | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const busy = run?.state === "measuring" || run?.state === "making";

  const load = useCallback(async () => {
    try {
      const response = await fetch(url);
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error ?? `The site answered ${response.status}.`);
      setRun(body.run);
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [url]);

  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      clearInterval(timer);
      settled.current();
    };
  }, [busy, load]);

  async function act(action: Action) {
    setSending(action);
    setConfirming(null);
    setError(null);
    try {
      setRun((await send<{ run: InfillRun }>(url, { body: { action } })).run);
      if (action === "approve") settled.current();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setSending(null);
    }
  }

  const button = (action: Action, label: string, primary = false, ask = false) => (
    <button
      type="button"
      className={primary ? "bs-btn bs-btn-primary" : "bs-btn"}
      disabled={sending !== null}
      onClick={() => (ask ? setConfirming(action) : void act(action))}
    >
      {label}
    </button>
  );

  if (run === undefined) return error ? <p role="alert" className="vo-alert mb-3">{error}</p> : null;
  const counts = run?.counts;
  const trialDone = counts ? counts.made + counts.flagged + counts.approved + counts.rejected > 0 : false;
  const tooBig = run?.growth != null && run.growth > MOST_GROWTH;

  return (
    <section aria-label="Every line" className="space-y-2 border-b pt-5 pb-5 text-[13px]">
      {!run ? (
        <p className="max-w-[75ch]">Measure every line first. It finds where each one is cut and what all the variants would cost and weigh. It spends nothing.</p>
      ) : run.state === "measuring" ? (
        <p role="status">Measuring lines: {run.measured.toLocaleString()} of {run.lines.toLocaleString()}. This spends nothing.</p>
      ) : (
        <>
          <p className="max-w-[75ch] tabular-nums">
            {count(run.measured - run.blocked.length, "line")} need {count(run.total, "variant")}, which add {megabytes(run.addedBytes)} to the packs
            {run.growth !== null && ` (${(run.growth * 100).toFixed(1)}%)`}. {run.missing.toLocaleString()} are left to make, for about {usd(run.costUsd)} at
            fish.audio&apos;s list price, plus a transcription of each.
          </p>
          {tooBig && <p className="vo-bad max-w-[75ch]">This grows the packs by more than the 20% that was agreed. Do not generate everything before deciding that.</p>}
          {counts && (
            <p role="status" className="text-muted-foreground tabular-nums">
              {[
                run.state === "making" && `Making ${count(counts.waiting + counts.making, "variant")}`,
                run.state === "paused" && `Paused with ${count(counts.waiting, "variant")} waiting`,
                counts.made && `${counts.made.toLocaleString()} to hear`,
                counts.flagged && `${counts.flagged.toLocaleString()} flagged`,
                counts.approved && `${counts.approved.toLocaleString()} approved`,
                counts.rejected && `${counts.rejected.toLocaleString()} rejected`,
                counts.failed && `${counts.failed.toLocaleString()} failed`,
                run.encoding > 0 && `${run.encoding.toLocaleString()} approved being prepared for the packs`,
              ].filter(Boolean).join(" · ")}
            </p>
          )}
          {run.creditAtStart !== null && (
            <p className="text-muted-foreground max-w-[75ch] tabular-nums">
              Your fish.audio balance was ${run.creditAtStart.toFixed(2)} when this started. Compare it with your balance now for the real cost.
            </p>
          )}
          {run.problem && <p role="alert" className="vo-bad max-w-[75ch]">Paused: {run.problem}</p>}
          {run.stuck.length > 0 && (
            <details>
              <summary className="vo-bad cursor-pointer">{count(run.stuck.length, "line")} could not be prepared for the packs. Each is tried again every 10 minutes.</summary>
              <ul className="text-muted-foreground mt-1 max-h-60 max-w-[90ch] overflow-y-auto">
                {run.stuck.map(({ file, reason }) => (
                  <li key={file} className="break-words">{file}: {reason}</li>
                ))}
              </ul>
            </details>
          )}
          {run.blocked.length > 0 && (
            <details>
              <summary className="cursor-pointer">{count(run.blocked.length, "line")} left as they are</summary>
              <ul className="text-muted-foreground mt-1 max-h-60 max-w-[90ch] overflow-y-auto">
                {run.blocked.map(({ file, reason }) => (
                  <li key={file} className="break-words">{file}: {reason}</li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {error && <p role="alert" className="vo-bad">{error}</p>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {confirming === "approve"
              ? `Approve ${count(counts?.made ?? 0, "variant")} for the next pack release? ${count(counts?.flagged ?? 0, "flagged one")} will wait for you.`
              : `Make ${count(run?.missing ?? 0, "variant")} for about ${usd(run?.costUsd ?? 0)} from your fish.audio balance?`}
          </span>
          {button(confirming, confirming === "approve" ? "Approve" : "Make them", true)}
          <button type="button" className="bs-btn bs-btn-text" onClick={() => setConfirming(null)}>Not now</button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {!run && button("measure", "Measure every line", true)}
          {run?.state === "ready" && run.missing > 0 && button("trial", "Make a trial of 20 lines", !trialDone)}
          {run?.state === "ready" && run.missing > 0 && button("generate", "Generate all", trialDone, true)}
          {run?.state === "ready" && button("measure", "Measure again")}
          {run?.state === "making" && button("pause", "Pause")}
          {run?.state === "paused" && button("resume", "Go on", true)}
          {(run?.state === "making" || run?.state === "paused") && button("cancel", "Stop and drop the rest")}
          {(counts?.made ?? 0) > 0 && run?.state !== "measuring" && button("approve", "Approve all", false, true)}
        </div>
      )}
    </section>
  );
}
