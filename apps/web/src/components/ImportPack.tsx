"use client";

import { useState } from "react";
import { usePlace } from "@/components/LangProvider";

import { Button } from "@/components/ui/button";
import { useUiText } from "@/components/UiTextProvider";
import { withLang, type Lang, type Place } from "@/lib/lang";
import { readPacks, zipEntries, type Clip, type Pack, type PackEntry } from "@/lib/pack-import/pack";
import { runImport, type Outcome } from "@/lib/pack-import/run";
import type { Verdict } from "@/lib/pack-import/store";
import { fill } from "@/lib/site-text/format";

/** One check request's worth: the route takes at most this many. */
const CHECK_BATCH = 1000;
/** Clips read and hashed at once: enough to overlap reads, few enough to bound memory. */
const HASH_AT_ONCE = 16;

type Checked = { pack: Pack; toImport: Clip[]; unmatched: number; skipped: number };
type Progress = { done: number; outcome?: Outcome };

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function post(url: string, body: object | FormData): Promise<Record<string, unknown>> {
  const response =
    body instanceof FormData
      ? await fetch(url, { method: "POST", body })
      : await fetch(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const answer = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof answer.error === "string" ? answer.error : `HTTP ${response.status}`);
  return answer;
}

async function check(place: Place, pack: Pack): Promise<Checked> {
  if (pack.error) return { pack, toImport: [], unmatched: 0, skipped: 0 };
  const verdicts: Verdict[] = [];
  for (let at = 0; at < pack.clips.length; at += CHECK_BATCH) {
    const batch = pack.clips.slice(at, at + CHECK_BATCH);
    const items = [];
    for (let i = 0; i < batch.length; i += HASH_AT_ONCE) {
      items.push(
        ...(await Promise.all(
          batch.slice(i, i + HASH_AT_ONCE).map(async (clip) => ({
            file: clip.file,
            sha256: await sha256Hex(await clip.entry.read()),
            modifiedAt: clip.entry.modifiedAt,
          })),
        )),
      );
    }
    const answer = await post(withLang(place, "/api/import/quests/check"), { items });
    verdicts.push(...(answer.verdicts as Verdict[]));
  }
  return {
    pack,
    toImport: pack.clips.filter((_, i) => verdicts[i] === "import"),
    unmatched: verdicts.filter((v) => v === "unmatched").length,
    skipped: verdicts.filter((v) => v === "skip").length,
  };
}

function folderEntries(files: FileList): PackEntry[] {
  return [...files].map((file) => ({
    path: file.webkitRelativePath || file.name,
    size: file.size,
    modifiedAt: file.lastModified,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
}

export default function ImportPack({ lang }: { lang: Lang }) {
  const place = usePlace();
  const t = useUiText().admin.importPack;
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<Checked[] | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});

  const pick = async (name: string, entries: () => Promise<PackEntry[]>) => {
    // A label ignores `disabled`, so a second pick during a read must be refused here.
    if (status !== null) return;
    setError(null);
    setChecked(null);
    setProgress({});
    try {
      setStatus(fill(t.reading, { name }));
      const packs = await readPacks(await entries(), lang);
      const out: Checked[] = [];
      for (const pack of packs) {
        setStatus(fill(t.checking, { n: pack.clips.length }));
        out.push(await check(place, pack));
      }
      setChecked(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStatus(null);
    }
  };

  const start = async ({ pack, toImport }: Checked) => {
    const setRun = (run: Progress) => setProgress((p) => ({ ...p, [pack.folder]: run }));
    setRun({ done: 0 });
    try {
      const { importId } = await post(withLang(place, "/api/import/quests/start"), { pack: pack.folder, clips: toImport.length });
      const outcome = await runImport(
        toImport,
        async (clip) => {
          const body = new FormData();
          body.set("file", clip.file);
          body.set("modifiedAt", String(clip.entry.modifiedAt));
          body.set("importId", String(importId));
          body.set("audio", new Blob([(await clip.entry.read()) as Uint8Array<ArrayBuffer>], { type: "audio/ogg" }), "clip.ogg");
          return (await post(withLang(place, "/api/import/quests"), body)).verdict as Verdict;
        },
        (done) => setRun({ done }),
      );
      setRun({ done: toImport.length, outcome });
    } catch (e) {
      // The import never started: bring its button back.
      setProgress(({ [pack.folder]: _, ...rest }) => rest);
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="outline" disabled={status !== null}>
          <label>
            {t.pickFolder}
            <input
              type="file"
              className="hidden"
              multiple
              {...{ webkitdirectory: "" }}
              onChange={(e) => {
                const files = e.target.files;
                if (files?.length) void pick(files[0].webkitRelativePath.split("/")[0], async () => folderEntries(files));
                e.target.value = "";
              }}
            />
          </label>
        </Button>
        <Button asChild variant="outline" disabled={status !== null}>
          <label>
            {t.pickZip}
            <input
              type="file"
              className="hidden"
              accept=".zip"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void pick(file.name, () => zipEntries(file));
                e.target.value = "";
              }}
            />
          </label>
        </Button>
      </div>

      {status && <p className="text-muted-foreground text-sm">{status}</p>}
      {error && <p className="text-destructive text-sm">{error}</p>}
      {checked?.length === 0 && <p className="text-sm">{t.noPack}</p>}

      {checked?.map((c) => {
        const run = progress[c.pack.folder];
        return (
          <section key={c.pack.folder} className="rounded-md border p-4 text-sm">
            <h2 className="font-medium">
              {c.pack.folder}
              {c.pack.version && <span className="text-muted-foreground">, v{c.pack.version}</span>}
            </h2>
            {c.pack.error ? (
              <p className="text-destructive mt-2">{c.pack.error}</p>
            ) : (
              <>
                <ul className="mt-2 space-y-0.5">
                  <li>{fill(t.clips, { n: c.pack.clips.length })}</li>
                  <li>{fill(t.toImport, { n: c.toImport.length })}</li>
                  {c.unmatched > 0 && <li className="text-muted-foreground">{fill(t.unmatched, { n: c.unmatched })}</li>}
                  {c.skipped > 0 && <li className="text-muted-foreground">{fill(t.skipped, { n: c.skipped })}</li>}
                  {c.pack.skipped.length > 0 && (
                    <li className="text-muted-foreground">
                      <details>
                        <summary>{fill(t.files, { n: c.pack.skipped.length })}</summary>
                        <ul className="mt-1 max-h-40 overflow-y-auto font-mono text-xs">
                          {c.pack.skipped.map((s) => (
                            <li key={s.path}>{s.path}</li>
                          ))}
                        </ul>
                      </details>
                    </li>
                  )}
                </ul>
                {!run ? (
                  c.toImport.length > 0 && (
                    <Button className="mt-3" onClick={() => void start(c)}>
                      {fill(t.start, { n: c.toImport.length })}
                    </Button>
                  )
                ) : run.outcome ? (
                  <div className="mt-3">
                    <p>{fill(t.done, { imported: run.outcome.imported, skipped: run.outcome.skipped })}</p>
                    {run.outcome.failed.length > 0 && (
                      <>
                        <p className="text-destructive mt-1">{fill(t.failed, { n: run.outcome.failed.length })}</p>
                        <ul className="max-h-40 overflow-y-auto font-mono text-xs">
                          {run.outcome.failed.map((f) => (
                            <li key={f.clip.file}>
                              {f.clip.file}: {f.error}
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="mt-3">{fill(t.sending, { done: run.done, n: c.toImport.length })}</p>
                )}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}
