import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { directionsFor, voiceDirected } = await import("./directions");
import type { CorpusLine } from "@/lib/corpus";
import type { ElevenLabsSettings } from "@/lib/generation/preference";
import type { DirectionsDeps } from "./directions";
import type { Design } from "./types";

const DESIGN = {
  id: "d1",
  slot: "dwarf-male-guard",
  version: 4,
  voiceId: "voice-1",
  voiceDeletedAt: null,
  holderId: "u1",
  holderName: "Rusty",
  samples: [
    { position: 0, sha256: "a".repeat(64), lineId: "q:1:accept", text: "[thick Scottish accent] Aye, the mines are deep.", npcName: null, characters: 1, credits: 1 },
  ],
  referenceSample: { sha256: "c".repeat(64), text: "Keep yer wits about ye.", characters: 1, credits: 1, voicedAt: "2026-12-01T00:00:00Z" },
} as unknown as Design;

const SAID = { directed: "[thick Scottish accent] [weary] Aye, the mines are [drawn out] deep.", notes: [{ tag: "[weary]", words: "Aye", heard: "breathy, falls" }] };

function deps(over: Partial<DirectionsDeps> = {}): DirectionsDeps {
  return {
    read: async () => DESIGN,
    line: async (_lang, lineId) => ({ lineId }) as CorpusLine,
    take: async (line, _lang, version) => Buffer.from(`${version ?? "live"} ${line.lineId}`),
    reference: async () => Buffer.from("game"),
    write: vi.fn(async () => SAID),
    settings: async () => ({ modelId: "eleven_v3", voiceSettings: {} }) as unknown as ElevenLabsSettings,
    override: async () => null,
    speak: vi.fn(async () => ({ ok: true, audio: Buffer.from("mp3"), credits: 60 }) as never),
    keepAudio: async () => "d".repeat(64),
    replace: vi.fn(async () => {}),
    lock: (_id, work) => work(),
    ...over,
  };
}

const lang = "enUS" as const;

describe("directionsFor", () => {
  it("has Gemini hear a sample line's live take and write into the version's own text of it", async () => {
    const d = deps();
    expect(await directionsFor({ lang, id: "d1", target: 0, apiKey: "k" }, d)).toEqual(SAID);
    const [call] = vi.mocked(d.write).mock.calls[0];
    expect(call).toMatchObject({ apiKey: "k", slot: "dwarf-male-guard", text: DESIGN.samples[0].text });
    expect(call.audio.toString()).toBe("live q:1:accept");
    expect(call.original).toMatch(/players hear in the game now/);
  });

  it("writes from the take picked to compare with", async () => {
    const d = deps();
    await directionsFor({ lang, id: "d1", target: 0, take: 2, apiKey: "k" }, d);
    const [call] = vi.mocked(d.write).mock.calls[0];
    expect(call.audio.toString()).toBe("2 q:1:accept");
    expect(call.original).toMatch(/take 2/);
  });

  it("writes the reference text's from the game clip", async () => {
    const d = deps();
    await directionsFor({ lang, id: "d1", target: "reference", apiKey: "k" }, d);
    const [call] = vi.mocked(d.write).mock.calls[0];
    expect([call.text, call.audio.toString()]).toEqual(["Keep yer wits about ye.", "game"]);
  });

  it("says what is missing before Gemini is paid", async () => {
    const d = deps({ take: async () => null, reference: async () => null, read: async () => ({ ...DESIGN, referenceSample: undefined }) });
    await expect(directionsFor({ lang, id: "d1", target: 0, apiKey: "k" }, d)).rejects.toThrow(/no live take/);
    await expect(directionsFor({ lang, id: "d1", target: "reference", apiKey: "k" }, d)).rejects.toThrow(/has not voiced the reference text/);
    await expect(directionsFor({ lang, id: "d1", target: 3, apiKey: "k" }, d)).rejects.toThrow(/no sample line 4/);
    expect(d.write).not.toHaveBeenCalled();
  });
});

describe("voiceDirected", () => {
  const input = { lang, id: "d1", target: 0 as const, text: SAID.directed, userId: "u1", apiKey: "k" };

  it("voices the directed line in the version's voice and keeps it beside the plain take, naming its line", async () => {
    const d = deps();
    await voiceDirected(input, d);
    expect(d.speak).toHaveBeenCalledWith(expect.objectContaining({ text: SAID.directed, voiceId: "voice-1" }));
    expect(d.replace).toHaveBeenCalledWith(lang, "d1", 0, {
      sha256: "d".repeat(64),
      lineId: "q:1:accept",
      text: SAID.directed,
      characters: SAID.directed.length,
      credits: 60,
    });
  });

  it("refuses changed words, an angle bracket, a model that reads tags aloud, and anybody but the holder, before spending", async () => {
    const d = deps();
    await expect(voiceDirected({ ...input, text: "[weary] Aye, the caves are deep." }, d)).rejects.toThrow(/same words/);
    await expect(voiceDirected({ ...input, text: `${SAID.directed} <b>` }, d)).rejects.toThrow(/angle bracket/);
    await expect(voiceDirected({ ...input, userId: "u2" }, d)).rejects.toThrow(/only they can use it/);
    const flash = deps({ settings: async () => ({ modelId: "eleven_flash_v2_5", voiceSettings: {} }) as unknown as ElevenLabsSettings });
    await expect(voiceDirected(input, flash)).rejects.toThrow(/need eleven_v3 or eleven_v4 or eleven_v4_turbo/);
    expect(d.speak).not.toHaveBeenCalled();
    expect(flash.speak).not.toHaveBeenCalled();
  });

  it("voices on eleven_v4 too, which performs tags as v3 does", async () => {
    const d = deps({ settings: async () => ({ modelId: "eleven_v4", voiceSettings: {} }) as unknown as ElevenLabsSettings });
    await voiceDirected(input, d);
    expect(d.speak).toHaveBeenCalled();
  });

  it("follows the slot's own model over the holder's", async () => {
    const d = deps({ settings: async () => ({ modelId: "eleven_flash_v2_5", voiceSettings: {} }) as unknown as ElevenLabsSettings, override: async () => ({ modelId: "eleven_v3", voiceSettings: {} }) as never });
    await voiceDirected(input, d);
    expect(d.speak).toHaveBeenCalled();
  });
});
