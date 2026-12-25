import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { analyseGroup, draftFromClip } = await import("./analyse");
import type { AnalyseDeps, DraftDeps } from "./analyse";
import type { GeminiResult } from "./types";

const voice = { voice_design_prompt: "p", preview_text: "t".repeat(120) };

function deps(over: Partial<AnalyseDeps> = {}): AnalyseDeps {
  return {
    groupIn: async () => ({ group: "orc-male", race: "orc", gender: "male", slots: [{ name: "orc-male-guard" }, { name: "orc-male-shady" }, { name: "orc-male-standard" }] }),
    gameClip: async (slot) => (slot === "orc-male-standard" ? null : Buffer.from(slot)),
    npcsOf: async (slot) => (slot === "orc-male-shady" ? ["Ulathek"] : ["Grunt"]),
    measure: async (clips) => clips.map((_, i) => ({ f0Hz: 100 + i }) as never),
    compare: vi.fn(async ({ clips }: { clips: { label: string }[] }): Promise<GeminiResult> => ({ voices: Object.fromEntries(clips.map((c) => [c.label, voice])) })),
    save: vi.fn(async (input) => ({ ...input, id: "a-1", createdAt: "now", createdByName: null })),
    random: () => 0,
    ...over,
  };
}

describe("analyseGroup", () => {
  it("compares the flavors with clips blind, and says which had none", async () => {
    const d = deps();
    const { analysis, missing } = await analyseGroup({ lang: "enUS", group: "orc-male", userId: "u", apiKey: "k" }, d);
    expect(missing).toEqual(["orc-male-standard"]);
    expect(Object.values(analysis.labels).sort()).toEqual(["orc-male-guard", "orc-male-shady"]);
    const sent = vi.mocked(d.compare).mock.calls[0][0];
    // The audio under each letter is that letter's slot's clip.
    for (const clip of sent.clips) expect(clip.audio.toString()).toBe(analysis.labels[clip.label]);
    expect(sent.prompt).toContain("Ulathek");
    expect(sent.prompt).not.toContain("shady");
    expect(analysis.measurements).toEqual({
      [sent.clips[0].label]: { f0Hz: 100 },
      [sent.clips[1].label]: { f0Hz: 101 },
    });
  });

  it("needs two flavors with clips to compare", async () => {
    const d = deps({ gameClip: async (slot) => (slot === "orc-male-guard" ? Buffer.from("g") : null) });
    await expect(analyseGroup({ lang: "enUS", group: "orc-male", userId: "u", apiKey: "k" }, d)).rejects.toThrow(/two/);
    expect(d.compare).not.toHaveBeenCalled();
  });

  it("stores nothing when Gemini fails", async () => {
    const d = deps({ compare: vi.fn(async () => Promise.reject(new Error("Gemini did not answer in JSON"))) });
    await expect(analyseGroup({ lang: "enUS", group: "orc-male", userId: "u", apiKey: "k" }, d)).rejects.toThrow(/JSON/);
    expect(d.save).not.toHaveBeenCalled();
  });

  it("works without measurements", async () => {
    const { analysis } = await analyseGroup({ lang: "enUS", group: "orc-male", userId: "u", apiKey: "k" }, deps({ measure: async () => null }));
    expect(analysis.measurements).toBeNull();
  });
});

describe("draftFromClip", () => {
  const draftDeps = (over: Partial<DraftDeps> = {}): DraftDeps => ({
    ...deps(),
    slotIn: async (_lang, slot) => (slot === "orc-male-peon" ? { name: slot, race: "orc", gender: "male", lineCount: 4, npcCount: 1 } : null),
    gameClip: async () => Buffer.from("clip"),
    npcsOf: async () => ["Cowardly Peon"],
    ...over,
  });

  it("has Gemini hear the slot's clip alone and returns its draft", async () => {
    const d = draftDeps();
    expect(await draftFromClip({ lang: "enUS", slot: "orc-male-peon", apiKey: "k" }, d)).toEqual(voice);
    const sent = vi.mocked(d.compare).mock.calls[0][0];
    expect(sent.clips).toEqual([{ label: "A", audio: Buffer.from("clip") }]);
    expect(sent.apiKey).toBe("k");
    expect(sent.prompt).toContain("Cowardly Peon");
    expect(sent.prompt).toContain("male orc");
    expect(sent.prompt).not.toContain("rankings");
  });

  it("refuses a slot without a reference clip, before asking Gemini", async () => {
    const d = draftDeps({ gameClip: async () => null });
    await expect(draftFromClip({ lang: "enUS", slot: "orc-male-peon", apiKey: "k" }, d)).rejects.toThrow(/no reference clip/);
    expect(d.compare).not.toHaveBeenCalled();
  });

  it("refuses a slot that is not on the roster", async () => {
    const d = draftDeps();
    await expect(draftFromClip({ lang: "enUS", slot: "../x", apiKey: "k" }, d)).rejects.toMatchObject({ status: 404 });
    expect(d.compare).not.toHaveBeenCalled();
  });
});
