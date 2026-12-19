import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { differenceFromLive, differenceFromReference } = await import("./difference");
import type { CorpusLine } from "@/lib/corpus";
import type { DifferenceDeps } from "./difference";
import type { Design } from "./types";

const DESIGN = {
  id: "d1",
  slot: "dwarf-male-guard",
  version: 4,
  prompt: "A dwarf guard.",
  analysis: { archetype: "Ironforge guards" },
  reviews: [
    { status: "needs-work", note: "accent too weak", observations: [{ by: "gemini", note: "accent fades" }] },
    { status: "needs-work", note: "" },
  ],
  samples: [
    { position: 0, sha256: "a".repeat(64), lineId: "q:1:accept", text: "[thick Scottish accent] Aye.", npcName: null, characters: 1, credits: 1 },
    { position: 1, sha256: "b".repeat(64), lineId: "g:abc", text: "Halt.", npcName: null, characters: 1, credits: 1 },
  ],
} as unknown as Design;

const SAID = { summary: "accent fades", note: "accent fades", wish: "keep the accent strong", aspects: [], fixes: ["Add 'strong Scottish accent'."] };

function deps(over: Partial<DifferenceDeps> = {}): DifferenceDeps {
  return {
    read: async () => DESIGN,
    line: async (_lang, lineId) => ({ lineId }) as CorpusLine,
    take: async (line) => Buffer.from(`live ${line.lineId}`),
    audio: async (sha) => Buffer.from(`new ${sha[0]}`),
    reference: async () => Buffer.from("ref"),
    referenceClip: async () => ({ audio: Buffer.from("window"), clipHash: "hash-1", updatedAt: "2026-12-01T00:00:00.000Z" }),
    analysis: async () => null,
    measure: vi.fn(async () => [{ f0Hz: 89, durationSec: 4 }, { f0Hz: 110, durationSec: 4 }, { f0Hz: 136, durationSec: 5 }]),
    view: vi.fn(async () => Buffer.from("png")),
    describe: vi.fn(async () => SAID),
    describeReference: vi.fn(async () => SAID),
    describeClaude: vi.fn(async () => ({ ...SAID, fixes: ["Add 'gravelly'."] })),
    ...over,
  };
}

const input = { lang: "enUS" as const, id: "d1", position: 1, apiKey: "k", by: "gemini" as const };

describe("differenceFromLive", () => {
  it("has Gemini hear the game reference, the chosen line's live take, then this version's take of it", async () => {
    const d = deps();
    expect(await differenceFromLive(input, d)).toEqual({ ...SAID, by: "gemini" });
    const [call] = vi.mocked(d.describe).mock.calls[0];
    // The same prompt and reviewers' notes Claude gets, so Gemini's prompt changes edit the real prompt.
    expect(call).toMatchObject({ apiKey: "k", slot: "dwarf-male-guard", version: 4, text: "Halt.", prompt: "A dwarf guard.", notes: ["accent too weak"] });
    expect([call.reference?.toString(), call.live.toString(), call.sample.toString()]).toEqual(["ref", "live g:abc", "new b"]);
    expect(d.describeClaude).not.toHaveBeenCalled();
  });

  it("compares with the take the reviewer picked, and says when it is not in the archive", async () => {
    const take = vi.fn(async (line: CorpusLine, _lang: string, version?: number) => (version === 2 ? Buffer.from(`v2 ${line.lineId}`) : null));
    const d = deps({ take });
    await differenceFromLive({ ...input, take: 2 }, d);
    expect(take).toHaveBeenCalledWith({ lineId: "g:abc" }, "enUS", 2);
    expect(vi.mocked(d.describe).mock.calls[0][0]).toMatchObject({ take: 2 });
    expect(vi.mocked(d.describe).mock.calls[0][0].live.toString()).toBe("v2 g:abc");
    await differenceFromLive({ ...input, by: "claude", take: 2 }, d);
    expect(vi.mocked(d.describeClaude).mock.calls[0][0]).toMatchObject({ take: 2 });
    await expect(differenceFromLive({ ...input, take: 5 }, d)).rejects.toThrow("v5 of g:abc is not in the archive");
  });

  it("still asks Gemini when the slot has no reference clip, or reading it fails", async () => {
    for (const reference of [async () => null, async () => Promise.reject(new Error("ffmpeg failed"))]) {
      const d = deps({ reference });
      await differenceFromLive(input, d);
      expect(vi.mocked(d.describe).mock.calls[0][0].reference).toBeNull();
    }
  });

  it("gives Claude the picture, the numbers, who uses the voice, the prompt and the reviewers' own notes", async () => {
    const d = deps();
    const said = await differenceFromLive({ ...input, by: "claude" }, d);
    expect(said).toEqual({ ...SAID, fixes: ["Add 'gravelly'."], by: "claude", image: Buffer.from("png").toString("base64") });
    const [clips] = vi.mocked(d.view).mock.calls[0];
    expect([clips.reference, clips.live, clips.sample].map(String)).toEqual(["ref", "live g:abc", "new b"]);
    expect(clips.label).toBe("v4");
    const [call] = vi.mocked(d.describeClaude).mock.calls[0];
    expect(call).toMatchObject({ apiKey: "k", slot: "dwarf-male-guard", version: 4, text: "Halt.", archetype: "Ironforge guards", prompt: "A dwarf guard." });
    // Observations are a judge's, not the reviewer's: only the reviewer's own words go as notes.
    expect(call.notes).toEqual(["accent too weak"]);
    expect(call.numbers).toMatch(/\| F0, mean pitch \(Hz\) \| 89 \| 110 \| 136 \|/);
    expect(call.numbers).toContain("v4 / live take: 1.25");
    expect(call.image?.toString()).toBe("png");
  });

  it("asks Claude with the numbers alone when the picture could not be drawn", async () => {
    const d = deps({ view: async () => null });
    expect(await differenceFromLive({ ...input, by: "claude" }, d)).toMatchObject({ by: "claude", image: null });
    expect(vi.mocked(d.describeClaude).mock.calls[0][0].image).toBeNull();
  });

  it("asks nothing of Claude when there is neither picture nor numbers, or no reference clip", async () => {
    const blind = deps({ view: async () => null, measure: async () => null });
    await expect(differenceFromLive({ ...input, by: "claude" }, blind)).rejects.toThrow(/picture and measurements/);
    const noReference = deps({ reference: async () => null });
    await expect(differenceFromLive({ ...input, by: "claude" }, noReference)).rejects.toThrow(/reference clip/);
    for (const d of [blind, noReference]) expect(d.describeClaude).not.toHaveBeenCalled();
  });

  it("asks nothing when a line has no live take", async () => {
    const d = deps({ take: async () => null });
    await expect(differenceFromLive(input, d)).rejects.toThrow(/no live take/);
    await expect(differenceFromLive({ ...input, by: "claude" }, d)).rejects.toThrow(/no live take/);
    expect(d.describe).not.toHaveBeenCalled();
    expect(d.describeClaude).not.toHaveBeenCalled();
  });

  it("refuses a line the version does not have", async () => {
    await expect(differenceFromLive({ ...input, position: 5 }, deps())).rejects.toThrow(/no sample line 6/);
  });
});

describe("differenceFromReference", () => {
  const VOICED = { ...DESIGN, referenceSample: { sha256: "c".repeat(64), text: "[thick Scottish accent] Well met.", characters: 1, credits: 1, voicedAt: "2026-12-10T00:00:00.000Z" } } as Design;
  const asked = { lang: "enUS" as const, id: "d1", apiKey: "k", by: "gemini" as const };

  it("has Gemini hear the stored reference clip, then this version saying its words", async () => {
    const d = deps({ read: async () => VOICED });
    expect(await differenceFromReference(asked, d)).toEqual({ ...SAID, by: "gemini" });
    const [call] = vi.mocked(d.describeReference).mock.calls[0];
    expect(call).toMatchObject({ apiKey: "k", slot: "dwarf-male-guard", version: 4, text: "[thick Scottish accent] Well met.", prompt: "A dwarf guard.", notes: ["accent too weak"] });
    expect([call.reference.toString(), call.sample.toString()]).toEqual(["window", "new c"]);
    expect(d.describe).not.toHaveBeenCalled();
  });

  it("gives Claude two clips, two columns and the reference as the target", async () => {
    const measure = vi.fn(async (_clips: Buffer[]) => [{ f0Hz: 89, durationSec: 4 }, { f0Hz: 136, durationSec: 5 }]);
    const d = deps({ read: async () => VOICED, measure });
    await differenceFromReference({ ...asked, by: "claude" }, d);
    expect(measure.mock.calls[0][0].map(String)).toEqual(["window", "new c"]);
    const [clips] = vi.mocked(d.view).mock.calls[0];
    expect(clips.live).toBeUndefined();
    expect([clips.reference, clips.sample].map(String)).toEqual(["window", "new c"]);
    const [call] = vi.mocked(d.describeClaude).mock.calls[0];
    expect(call.take).toBe("reference");
    expect(call.numbers).toMatch(/\| F0, mean pitch \(Hz\) \| 89 \| 136 \|/);
    expect(call.numbers).toContain("v4 / reference (game): 1.25");
  });

  it("asks nothing before the text is voiced, without a stored clip, or once the clip changed", async () => {
    await expect(differenceFromReference(asked, deps())).rejects.toThrow(/has not voiced the reference text/);
    await expect(differenceFromReference(asked, deps({ read: async () => VOICED, referenceClip: async () => null }))).rejects.toThrow(/no reference clip/);
    const changed = deps({ read: async () => VOICED, referenceClip: async () => ({ audio: Buffer.from("new window"), clipHash: "hash-1", updatedAt: "2026-12-11T00:00:00.000Z" }) });
    await expect(differenceFromReference(asked, changed)).rejects.toThrow(/changed after v4 voiced its text/);
  });

  it("goes by the clip the take was voiced from, which pinning the reference does not change", async () => {
    const kept = { ...VOICED, referenceSample: { ...VOICED.referenceSample!, clipHash: "hash-1" } } as Design;
    const pinned = async () => ({ audio: Buffer.from("window"), clipHash: "hash-1", updatedAt: "2026-12-11T00:00:00.000Z" });
    expect(await differenceFromReference(asked, deps({ read: async () => kept, referenceClip: pinned }))).toMatchObject({ by: "gemini" });
    const recut = async () => ({ audio: Buffer.from("new window"), clipHash: "hash-2", updatedAt: "2026-12-01T00:00:00.000Z" });
    await expect(differenceFromReference(asked, deps({ read: async () => kept, referenceClip: recut }))).rejects.toThrow(/changed after v4 voiced its text/);
  });
});
