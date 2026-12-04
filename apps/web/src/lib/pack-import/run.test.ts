import { describe, expect, it } from "vitest";

import type { Clip } from "./pack";
import { runImport } from "./run";

const clips: Clip[] = Array.from({ length: 10 }, (_, i) => ({
  file: `quests/${i}-accept.mp3`,
  entry: { path: `${i}.ogg`, size: 1, modifiedAt: 0, read: async () => new Uint8Array() },
}));

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("runImport", () => {
  it("never has more than four clips in flight", async () => {
    let inFlight = 0;
    let most = 0;
    const result = await runImport(clips, async () => {
      most = Math.max(most, ++inFlight);
      await tick();
      inFlight--;
      return "import";
    }, () => {});
    expect(most).toBe(4);
    expect(result).toEqual({ imported: 10, skipped: 0, failed: [] });
  });

  it("tries a clip again after a failure", async () => {
    const tries = new Map<string, number>();
    const result = await runImport(clips.slice(0, 1), async (clip) => {
      const n = (tries.get(clip.file) ?? 0) + 1;
      tries.set(clip.file, n);
      if (n < 3) throw new Error("HTTP 502");
      return "import";
    }, () => {});
    expect(result.imported).toBe(1);
    expect(tries.get(clips[0].file)).toBe(3);
  });

  it("lists a clip that failed three times and goes on with the rest", async () => {
    const result = await runImport(clips.slice(0, 3), async (clip) => {
      if (clip.file === clips[1].file) throw new Error("The clip is mp3");
      return clip.file === clips[2].file ? "skip" : "import";
    }, () => {});
    expect(result).toEqual({ imported: 1, skipped: 1, failed: [{ clip: clips[1], error: "The clip is mp3" }] });
  });

  it("reports progress up to every clip", async () => {
    const seen: number[] = [];
    await runImport(clips, async () => "import", (done) => seen.push(done));
    expect(seen.at(-1)).toBe(10);
  });
});
