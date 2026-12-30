"use client";

import { Loader2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import Link from "@/components/LocaleLink";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import { Button } from "@/components/ui/button";
import { useFileDrop } from "@/components/useFileDrop";
import { withLang } from "@/lib/lang";
import { RECORDING_ACCEPT, type Match } from "@/lib/recordings/match";
import { uploadRecording } from "@/lib/recordings/upload";
import type { LineSource } from "@/lib/sections";
import { cn } from "@/lib/utils";


type Matched = Extract<Match, { file: string }>;

type Plan = { matched: Matched[]; refused: Match[]; files: Map<string, File> };

/**
 * How many files are in flight at once. Each is probed and archived on the server before it
 * answers, so a few at a time keeps a session's upload from taking N round trips end to end
 * without asking one request to carry more than one file.
 */
const PARALLEL = 3;

type Progress = { done: number; total: number; failed: { name: string; error: string }[] };

/**
 * A session's worth of recordings at once, matched to lines by name.
 *
 * Two steps, so nothing lands anywhere unexpected: the names go to the server first, and
 * the actor sees which line each file will become and which files will not land at all,
 * before a byte of audio is sent. Then each goes in a request of its own, a few at a time,
 * which is what the route takes and what lets one refused file fail alone. Over the whole language, not the
 * page: a session is recorded from a script, not from whatever the filter shows.
 */
export default function RecordingDropZone({ source, onUploaded }: { source: LineSource; onUploaded: () => void }) {
  const t = useUiText().catalogue.recording;
  const place = usePlace();
  const input = useRef<HTMLInputElement>(null);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploading = progress !== null && progress.done < progress.total;
  const [agreed, setAgreed] = useAgreed();

  async function match(dropped: File[]) {
    if (dropped.length === 0) return;
    setError(null);
    setProgress(null);
    const files = new Map(dropped.map((file) => [file.name, file]));
    try {
      const response = await fetch(withLang(place, "/api/recordings/match"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, names: [...files.keys()] }),
      });
      if (!response.ok) {
        setError(`could not match the files (${response.status})`);
        return;
      }
      const { matches } = (await response.json()) as { matches: Match[] };
      setPlan({
        matched: matches.filter((m): m is Matched => m.file !== null),
        refused: matches.filter((m) => m.file === null),
        files,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function upload(current: Plan) {
    const state: Progress = { done: 0, total: current.matched.length, failed: [] };
    setProgress({ ...state });
    const queue = [...current.matched];
    async function worker() {
      for (let match = queue.shift(); match; match = queue.shift()) {
        const result = await uploadRecording(place, { source, file: match.file }, current.files.get(match.name)!);
        state.done++;
        if (!result.ok) state.failed.push({ name: match.name, error: result.error });
        if (!result.ok && result.agreement) setAgreed(false);
        setProgress({ ...state, failed: [...state.failed] });
      }
    }
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    setPlan(null);
    onUploaded();
  }

  const drop = useFileDrop((files) => {
    if (!uploading) void match(files);
  });

  if (agreed === false) {
    const here = typeof window === "undefined" ? "" : window.location.pathname + window.location.search;
    return (
      <div className="rounded-md border border-dashed px-3 py-2 text-sm">
        {t.agreementNeeded}{" "}
        <Link href={`/agreement?next=${encodeURIComponent(here)}`} className="underline underline-offset-4">
          {t.agreementLink}
        </Link>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "rounded-md border border-dashed px-3 py-2 text-sm",
        drop.over ? "border-ring bg-accent/40" : "border-border",
      )}
      {...drop.handlers}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Upload className="text-muted-foreground size-4" />
        <span>{t.drop}</span>
        <Button variant="outline" size="xs" disabled={uploading} onClick={() => input.current?.click()}>
          {t.choose}
        </Button>
        <span className="text-muted-foreground text-xs">
          {fill(t.nameEach, { pattern: t.naming[source] })}
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept={RECORDING_ACCEPT}
          className="hidden"
          onChange={(event) => {
            void match([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>

      {error && (
        <p role="alert" className="text-destructive mt-2 text-xs">
          {error}
        </p>
      )}

      {plan && !uploading && (
        <div className="mt-2 space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              {fill(t.matched, { matched: plan.matched.length, all: plan.matched.length + plan.refused.length })}
            </span>
            <Button size="xs" disabled={plan.matched.length === 0} onClick={() => void upload(plan)}>
              {fill(t.uploadCount, { n: plan.matched.length })}
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setPlan(null)}>
              {t.cancel}
            </Button>
          </div>
          {plan.refused.length > 0 && (
            <ul className="text-muted-foreground max-h-40 overflow-y-auto">
              {plan.refused.map((match) => (
                <li key={match.name}>
                  <span className="text-foreground font-mono">{match.name}</span>:{" "}
                  {"reason" in match && t.reasons[match.reason]}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {progress && (
        <div className="mt-2 space-y-1 text-xs">
          <div className="flex items-center gap-2">
            {uploading && <Loader2 className="size-3 animate-spin" />}
            <span>
              {uploading ? t.uploading : t.uploaded} {fill(t.of, { done: progress.done - progress.failed.length, total: progress.total })}
              {progress.failed.length > 0 && ", " + fill(t.refused, { n: progress.failed.length })}
            </span>
          </div>
          {progress.failed.length > 0 && (
            <ul className="text-destructive max-h-40 overflow-y-auto">
              {progress.failed.map((failure) => (
                <li key={failure.name}>{failure.error}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Whether the actor has a standing agreement; null until known. Asked here so the drop zone says
 * so before a session's files are chosen, rather than refusing each of them after.
 */
function useAgreed(): [boolean | null, (agreed: boolean) => void] {
  const [agreed, setAgreed] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/agreement")
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { standing: unknown } | null) => {
        if (live && body) setAgreed(body.standing !== null);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return [agreed, setAgreed];
}
