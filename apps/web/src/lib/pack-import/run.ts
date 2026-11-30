/** The import page's upload loop, apart from the page so it can be tested without a browser. */
import type { Clip } from "./pack";

export type Sent = "import" | "skip" | "unmatched";

export type Outcome = { imported: number; skipped: number; failed: { clip: Clip; error: string }[] };

/**
 * Sends every clip, `concurrency` at a time, each tried up to `attempts` times: a dropped
 * request on a long upload is retried rather than left for the admin to find.
 */
export async function runImport(
  clips: Clip[],
  send: (clip: Clip) => Promise<Sent>,
  onProgress: (done: number, failed: Outcome["failed"]) => void,
  { concurrency = 4, attempts = 3 } = {},
): Promise<Outcome> {
  const outcome: Outcome = { imported: 0, skipped: 0, failed: [] };
  let next = 0;
  let done = 0;

  const one = async (clip: Clip) => {
    for (let attempt = 1; ; attempt++) {
      try {
        if ((await send(clip)) === "import") outcome.imported++;
        else outcome.skipped++;
        return;
      } catch (error) {
        if (attempt >= attempts) {
          outcome.failed.push({ clip, error: error instanceof Error ? error.message : String(error) });
          return;
        }
      }
    }
  };

  const worker = async () => {
    while (next < clips.length) {
      await one(clips[next++]);
      onProgress(++done, outcome.failed);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, clips.length) }, worker));
  return outcome;
}
