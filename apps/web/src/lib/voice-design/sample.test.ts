import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { sampleDesign, sampleDirectionOf, sampleReference } = await import("./sample");
const { shapedText } = await import("@/lib/generation/files");
import type { CorpusLine } from "@/lib/corpus";
import type { SampleDeps } from "./sample";
import type { Design } from "./types";

const SLOT = "orc-male-shady";
const line = (lineId: string, text: string, voice = SLOT) =>
  ({ lineId, text, voice, npcName: "Ulathek", generatable: true, playerGender: null }) as CorpusLine;
const LINES = [
  line("q:1:accept", "A long quest text about demons and debts."),
  line("f:1:orc-male-shady", "You dog, now I'll trap your soul!"),
  line("g:abc", "What do you want, speak quickly."),
  line("q:2:accept", "Guard this gate.", "orc-male-guard"),
];

const DESIGN = {
  id: "d1",
  slot: SLOT,
  version: 2,
  voiceId: "voice-9",
  voiceDeletedAt: null,
  holderId: "u1",
  holderName: "Ann",
  samples: [] as Design["samples"],
} as Design;

function deps(design: Partial<Design> = {}, over: Partial<SampleDeps> = {}): SampleDeps {
  return {
    read: vi.fn(async () => ({ ...DESIGN, ...design })),
    slotDesigns: async () => [],
    lines: async () => LINES,
    shaper: async (_lang, _settings, direction) => (l) => `${direction ? `${direction} ` : ""}[gruff] ${l.text}`,
    settings: async () => ({ modelId: "eleven_v4", voiceSettings: { stability: 0.4 }, seedStrategy: "npc" }) as never,
    override: async () => null,
    speak: vi.fn(async ({ text }) => ({
      ok: true as const,
      audio: Buffer.from(text),
      leadIn: false,
      leadInSec: null,
      credits: 7,
      costUsd: null,
      words: null,
      made: {} as never,
    })),
    keepAudio: async (data) => data.length.toString(16).padStart(64, "0"),
    replace: vi.fn(async () => {}),
    reference: async () => ({ transcript: "Lok'tar, stranger. What brings you here?", clipHash: "hash-1" }),
    shapeReference: async (_lang, _settings, slot, text, direction) => `${direction ? `${direction} ` : ""}[${slot}] ${text}`,
    replaceReference: vi.fn(async () => {}),
    lock: (_id, work) => work(),
    ...over,
  };
}

const input = { lang: "enUS" as const, id: "d1", userId: "u1", apiKey: "k" };

describe("sampleDesign", () => {
  it("voices the default lines in the version's voice, shaped as regeneration would, with the caller's model", async () => {
    const d = deps();
    await sampleDesign(input, d);
    expect(vi.mocked(d.speak).mock.calls.map(([call]) => [call.voiceId, call.settings.modelId])).toEqual([
      ["voice-9", "eleven_v4"],
      ["voice-9", "eleven_v4"],
      ["voice-9", "eleven_v4"],
    ]);
    const [, , samples, made] = vi.mocked(d.replace).mock.calls[0];
    expect(samples.map((s) => s.lineId).sort()).toEqual(["f:1:orc-male-shady", "g:abc", "q:1:accept"]);
    expect(samples[0].text.startsWith("[gruff] ")).toBe(true);
    expect(samples[0]).toMatchObject({ credits: 7, npcName: "Ulathek" });
    expect(made).toEqual({ model: "eleven_v4", settings: { stability: 0.4 } });
  });

  it("voices with the slot's own model and voice settings over the caller's, and records them", async () => {
    const override = vi.fn(async () => ({ modelId: "eleven_multilingual_v2", voiceSettings: { stability: 0.8, similarity_boost: 0.5, style: 0, use_speaker_boost: false } }));
    const d = deps({}, { override });
    await sampleDesign(input, d);
    expect(override).toHaveBeenCalledWith("enUS", DESIGN.slot);
    const [call] = vi.mocked(d.speak).mock.calls[0];
    expect(call.settings).toMatchObject({ modelId: "eleven_multilingual_v2", voiceSettings: { stability: 0.8 }, seedStrategy: "npc" });
    expect(vi.mocked(d.replace).mock.calls[0][3]).toEqual({ model: "eleven_multilingual_v2", settings: { stability: 0.8, similarity_boost: 0.5, style: 0, use_speaker_boost: false } });
  });

  it("records only the settings a v4 model was sent", async () => {
    const override = async () => ({ modelId: "eleven_v4", voiceSettings: { stability: 0.8, similarity_boost: 0.5, style: 0.3, use_speaker_boost: true } });
    const d = deps({}, { override });
    await sampleDesign(input, d);
    expect(vi.mocked(d.replace).mock.calls[0][3]).toEqual({ model: "eleven_v4", settings: { stability: 0.8, similarity_boost: 0.5 } });
  });

  it("adds the direction asked for to every line", async () => {
    const d = deps();
    await sampleDesign({ ...input, direction: "[thick Scottish accent]" }, d);
    const [, , samples] = vi.mocked(d.replace).mock.calls[0];
    expect(samples.every((s) => s.text.startsWith("[thick Scottish accent] [gruff] "))).toBe(true);
  });

  it("voices the lines last voiced again, topped up to three", async () => {
    const d = deps({ samples: [{ lineId: "g:abc" }, { lineId: "q:1:accept" }] as Design["samples"] });
    await sampleDesign(input, d);
    const [, , samples] = vi.mocked(d.replace).mock.calls[0];
    expect(samples.map((s) => s.lineId)).toEqual(["g:abc", "q:1:accept", "f:1:orc-male-shady"]);
  });

  it("picks other lines when asked, and keeps the old ones only to make up three", async () => {
    const more = [...LINES, line("g:def", "Another gossip line, a fresh one."), line("q:3:accept", "Another quest text.")];
    const d = { ...deps({ samples: [{ lineId: "g:abc" }, { lineId: "q:1:accept" }, { lineId: "f:1:orc-male-shady" }] as Design["samples"] }), lines: async () => more };
    await sampleDesign({ ...input, lines: "other" }, d);
    const [, , samples] = vi.mocked(d.replace).mock.calls[0];
    const ids = samples.map((s) => s.lineId);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining(["g:def", "q:3:accept"]));
  });

  it("voices a new version on the lines the slot's previous version was last voiced on", async () => {
    const more = [...LINES, line("g:def", "Another gossip line, a fresh one."), line("q:3:accept", "Another quest text.")];
    // v1 was voiced on other lines; v2 has voiced nothing yet.
    const v1 = { ...DESIGN, id: "d0", version: 1, samples: [{ lineId: "g:def" }, { lineId: "q:3:accept" }, { lineId: "f:1:orc-male-shady" }] } as Design;
    const d = { ...deps(), lines: async () => more, slotDesigns: async () => [{ ...DESIGN, samples: [] }, v1] as Design[] };
    await sampleDesign(input, d);
    expect(vi.mocked(d.replace).mock.calls[0][2].map((s) => s.lineId)).toEqual(["g:def", "q:3:accept", "f:1:orc-male-shady"]);
  });

  it("keeps its own lines once a version has some, whatever the slot's other versions were voiced on", async () => {
    const own = [{ lineId: "g:abc" }, { lineId: "q:1:accept" }, { lineId: "f:1:orc-male-shady" }] as Design["samples"];
    const slotDesigns = vi.fn(async () => [] as Design[]);
    const d = { ...deps({ samples: own }), slotDesigns };
    await sampleDesign(input, d);
    expect(vi.mocked(d.replace).mock.calls[0][2].map((s) => s.lineId)).toEqual(["g:abc", "q:1:accept", "f:1:orc-male-shady"]);
    expect(slotDesigns).not.toHaveBeenCalled();
  });

  it("borrows from an earlier version, never a later one, whatever order they come in", async () => {
    const more = [...LINES, line("g:def", "Another gossip line, a fresh one."), line("q:3:accept", "Another quest text.")];
    const v1 = { ...DESIGN, id: "d0", version: 1, samples: [{ lineId: "g:def" }, { lineId: "q:3:accept" }, { lineId: "f:1:orc-male-shady" }] } as Design;
    const v3 = { ...DESIGN, id: "d3", version: 3, samples: [{ lineId: "g:abc" }] } as Design;
    const d = { ...deps(), lines: async () => more, slotDesigns: async () => [v3, v1] };
    await sampleDesign(input, d);
    expect(vi.mocked(d.replace).mock.calls[0][2].map((s) => s.lineId)).toEqual(["g:def", "q:3:accept", "f:1:orc-male-shady"]);
  });

  it("picks other lines than the borrowed ones when asked", async () => {
    const more = [...LINES, line("g:def", "Another gossip line, a fresh one."), line("q:3:accept", "Another quest text.")];
    const v1 = { ...DESIGN, id: "d0", version: 1, samples: [{ lineId: "g:def" }, { lineId: "q:3:accept" }] } as Design;
    const d = { ...deps(), lines: async () => more, slotDesigns: async () => [v1] };
    await sampleDesign({ ...input, lines: "other" }, d);
    expect(vi.mocked(d.replace).mock.calls[0][2].map((s) => s.lineId)).toEqual(expect.arrayContaining(["g:abc", "q:1:accept"]));
  });

  it("voices the default lines when the slot's other versions cannot be read", async () => {
    const d = { ...deps(), slotDesigns: async () => Promise.reject(new Error("connection lost")) };
    await sampleDesign(input, d);
    expect(vi.mocked(d.replace).mock.calls[0][2].map((s) => s.lineId).sort()).toEqual(["f:1:orc-male-shady", "g:abc", "q:1:accept"]);
  });

  const voicedThree = [
    { position: 0, sha256: "a".repeat(64), lineId: "q:1:accept", text: "[gruff] old quest", npcName: "Ulathek", characters: 17, credits: 3 },
    { position: 1, sha256: "b".repeat(64), lineId: "f:1:orc-male-shady", text: "[gruff] old bark", npcName: "Ulathek", characters: 16, credits: 3 },
    { position: 2, sha256: "c".repeat(64), lineId: "g:abc", text: "[gruff] old gossip", npcName: "Ulathek", characters: 18, credits: 3 },
  ] as Design["samples"];

  it("voices one line again and keeps the other two as they were", async () => {
    const d = deps({ samples: voicedThree });
    await sampleDesign({ ...input, position: 1 }, d);
    expect(vi.mocked(d.speak).mock.calls.map(([call]) => call.text)).toEqual(["[gruff] You dog, now I'll trap your soul!"]);
    const [, , samples] = vi.mocked(d.replace).mock.calls[0];
    expect(samples.map((s) => [s.position, s.lineId])).toEqual([[0, "q:1:accept"], [1, "f:1:orc-male-shady"], [2, "g:abc"]]);
    expect(samples[0]).toEqual(voicedThree[0]);
    expect(samples[2]).toEqual(voicedThree[2]);
    expect(samples[1].sha256).not.toBe(voicedThree[1].sha256);
  });

  it("swaps one line for another of its kind", async () => {
    const more = [...LINES, line("f:2:orc-male-shady", "Begone, before I lose my patience!")];
    const d = { ...deps({ samples: voicedThree }), lines: async () => more };
    await sampleDesign({ ...input, position: 1, lines: "other" }, d);
    const [, , samples] = vi.mocked(d.replace).mock.calls[0];
    expect(samples.map((s) => s.lineId)).toEqual(["q:1:accept", "f:2:orc-male-shady", "g:abc"]);
  });

  it("refuses one line with nothing to voice in its place, before spending", async () => {
    const d = deps({ samples: voicedThree });
    await expect(sampleDesign({ ...input, position: 3 }, d)).rejects.toThrow(/no sample line 4/);
    await expect(sampleDesign({ ...input, position: 0, lines: "other" }, d)).rejects.toThrow(/no other line/);
    const gone = { ...deps({ samples: voicedThree }), lines: async () => LINES.filter((l) => l.lineId !== "g:abc") };
    await expect(sampleDesign({ ...input, position: 2 }, gone)).rejects.toThrow(/no longer/);
    expect(d.speak).not.toHaveBeenCalled();
    expect(gone.speak).not.toHaveBeenCalled();
  });

  it("is the holder's alone, and spends nothing for anybody else", async () => {
    const d = deps({ holderId: "u2", holderName: "Bo" });
    await expect(sampleDesign(input, d)).rejects.toThrow(/Bo's ElevenLabs account/);
    expect(d.speak).not.toHaveBeenCalled();
  });

  it("refuses a second run on the same version before spending", async () => {
    const d = { ...deps(), lock: async () => Promise.reject(new Error("someone is already working on this version")) };
    await expect(sampleDesign(input, d)).rejects.toThrow(/already working/);
    expect(d.speak).not.toHaveBeenCalled();
  });

  it("needs a saved voice", async () => {
    const d = deps({ voiceId: null, holderId: null });
    await expect(sampleDesign(input, d)).rejects.toThrow(/no voice/);
  });
});

describe("sampleReference", () => {
  it("voices the whole reference transcript, shaped for the slot, and keeps it apart from the sample lines", async () => {
    const d = deps();
    await sampleReference({ ...input, direction: "[whispering]" }, d);
    const text = "[whispering] [orc-male-shady] Lok'tar, stranger. What brings you here?";
    expect(d.speak).toHaveBeenCalledWith(expect.objectContaining({ text, voiceId: "voice-9" }));
    expect(d.replaceReference).toHaveBeenCalledWith("enUS", "d1", { sha256: text.length.toString(16).padStart(64, "0"), text, characters: text.length, credits: 7, clipHash: "hash-1" });
    expect(d.replace).not.toHaveBeenCalled();
  });

  it("refuses a slot with no reference text, and anybody but the holder, before spending", async () => {
    const none = deps({}, { reference: async () => null });
    await expect(sampleReference(input, none)).rejects.toThrow(/no fish.audio reference/);
    const other = deps({ holderId: "u2", holderName: "Bo" });
    await expect(sampleReference(input, other)).rejects.toThrow(/Bo's ElevenLabs account/);
    expect(none.speak).not.toHaveBeenCalled();
    expect(other.speak).not.toHaveBeenCalled();
  });
});

describe("a sample's direction in place of the slot's own", () => {
  const TAGS = { dwarf: "[Scottish accent]", "dwarf-male-young": "[young]" };
  const shape = (text: string, own?: string | null, npc?: string) => shapedText(text, "enUS", { voice: "dwarf-male", playerGender: null }, "elevenlabs", TAGS, npc, own);

  it("sends the slot's own unchanged, said once, when the field is left as it starts", () => {
    expect(shape("Hello. How are you?", "[Scottish accent]")).toBe(shape("Hello. How are you?"));
  });

  it("drops the slot's accent for a cleared direction, keeping another voice's in the line", () => {
    expect(shape("Hello. _dwarf-male-young_ Hi.", null)).toBe("Hello. _dwarf-male-young_ [Scottish accent] [young] Hi.");
  });

  it("puts another direction before the NPC's own", () => {
    expect(shape("Hello.", "[Irish accent]", "[drunk]")).toBe("[Irish accent] [drunk] Hello.");
  });
});

describe("sampleDirectionOf", () => {
  it("leaves the slot's own for no direction, none for an empty one, and brackets a typed one", () => {
    expect(sampleDirectionOf(undefined)).toBeUndefined();
    expect(sampleDirectionOf("  ")).toBeNull();
    expect(sampleDirectionOf(" Scottish accent ")).toBe("[Scottish accent]");
  });

  it("brackets words typed after a slot's tags, and refuses a bracket without its pair", () => {
    expect(sampleDirectionOf("[Scottish accent] [young] drunk")).toBe("[Scottish accent] [young] [drunk]");
    expect(() => sampleDirectionOf("[Scottish accent drunk")).toThrow(/without its pair/);
  });
});
