import { describe, expect, it } from "vitest";

import { directedTurns, saysNow, spokenFor, takeHash } from "./files";
import { LAYOUTS, type Layout } from "./layout";
import { absentVoice, hasEveryVoice } from "./needed-voice";
import { SHAPE } from "./speakers/shape";
import { spokenHash } from "./spoken-hash";

const NARRATED = "Excellent.\n<He opens the note.>\nThere we are.";
const MARKED = "_gnome-female-1_ One. _narrator-male_ Two.";
const PLAIN = "Excellent.\nThere we are.";
const VOICE = "gnome-female-1";

describe("the hash a quests take records", () => {
  it("is the text's own for a line of one voice, whoever speaks it", () => {
    expect(takeHash(PLAIN, "fish", VOICE, {}, undefined)).toBe(spokenHash(PLAIN));
    expect(takeHash(PLAIN, "elevenlabs", VOICE, {}, undefined)).toBe(spokenHash(PLAIN));
  });

  it("is the text's own for a fish.audio line read by one voice, which was always sent bare", () => {
    expect(takeHash("<He nods.>", "fish", VOICE, {}, undefined)).toBe(spokenHash("<He nods.>"));
    const own = `_${VOICE}_ One. Two.`;
    expect(takeHash(own, "fish", VOICE, {}, undefined)).toBe(spokenHash(own));
  });

  it("is the text's own for ElevenLabs, several voices or not", () => {
    expect(takeHash(NARRATED, "elevenlabs", VOICE, {}, undefined)).toBe(spokenHash(NARRATED));
    expect(takeHash(MARKED, "elevenlabs", VOICE, {}, undefined)).toBe(spokenHash(MARKED));
    const direction = "<The note says _dryad_ on it.>";
    expect(takeHash(direction, "elevenlabs", VOICE, {}, undefined)).toBe(spokenHash(direction));
  });

  it("moves for a fish.audio line of several voices, so a take with speaker tags reads as outdated", () => {
    expect(takeHash(NARRATED, "fish", VOICE, {}, undefined)).not.toBe(spokenHash(NARRATED));
    expect(takeHash(MARKED, "fish", VOICE, {}, undefined)).not.toBe(spokenHash(MARKED));
  });

  it("moves for a fish.audio request ending in a colon, so a take made from it reads as outdated", () => {
    const paragraph = "Dice la nota:\nSí, díganles.";
    expect(takeHash(paragraph, "fish", VOICE, {}, undefined)).not.toBe(spokenHash(paragraph));
    expect(takeHash("Escucha:", "fish", VOICE, {}, undefined)).not.toBe(spokenHash("Escucha:"));
    expect(takeHash(paragraph, "elevenlabs", VOICE, {}, undefined)).toBe(spokenHash(paragraph));
  });

  it("moves for a stage direction ending in a colon, sent without its brackets", () => {
    const direction = "<Lee la nota en voz alta:>";
    expect(takeHash(direction, "fish", VOICE, {}, undefined)).not.toBe(spokenHash(direction));
  });

  it("stays for a colon with words after it in the same request", () => {
    const inside = "Dice así: hay que esperar.";
    expect(takeHash(inside, "fish", VOICE, {}, undefined)).toBe(spokenHash(inside));
  });

  it.each(LAYOUTS)("marks a take from before a bare voice marker was understood as outdated on %s", (layout) => {
    const text = "_narrator-male_ They meet. _dryad_ Hello.";
    const oldTurn = { speaker: "npc", voice: "narrator-male", text: "They meet. _dryad_ Hello.", instructions: null };
    const oldHash = spokenHash(layout === "voicestudio" ? JSON.stringify([oldTurn]) : text);
    expect(takeHash(text, layout, VOICE, {}, undefined)).not.toBe(oldHash);
  });

  it.each(LAYOUTS)("reads a bare marker as a required voice and sends its words to that voice on %s", (layout) => {
    const text = "_narrator-male_ They meet. _dryad_ Hello.";
    const hasNarrator = (slot: string) => slot === "narrator-male";
    expect(absentVoice(text, VOICE, layout, hasNarrator)).toBe("dryad");
    const turns = directedTurns(SHAPE[layout](text, undefined), VOICE, {}, undefined);
    expect(turns.map(({ slot, text }) => [slot, text])).toEqual([
      ["narrator-male", "They meet."],
      ["dryad", "Hello."],
    ]);
  });
});

describe("whether a take still says its line", () => {
  const plain = { text: "Hello.", voice: VOICE };
  const directed = { text: "[sighs] Hello.", voice: VOICE };
  const made = (provider: "elevenlabs" | "voicestudio" | "import", line = plain) => ({
    provider,
    modelId: null,
    spokenHash: provider === "import" ? null : spokenHash(spokenFor(line, "enUS", provider, {})),
  });

  it("is asked of what its own generator is sent", () => {
    expect(saysNow(made("elevenlabs"), plain, "enUS", {})).toBe(true);
    expect(saysNow(made("elevenlabs"), directed, "enUS", {})).toBe(false);
    expect(saysNow(made("voicestudio"), directed, "enUS", {})).toBe(true);
  });

  it("is no for an imported take, which has no hash", () => {
    expect(saysNow(made("import"), plain, "enUS", {})).toBe(false);
  });
});

it.each(["[laughs]", "<laughs>"])("needs no voice for %s on VoiceStudio, which is sent neither", (text) => {
  const ready = (layout: Layout) => hasEveryVoice(text, VOICE, layout, () => true);
  expect([ready("voicestudio"), ready("elevenlabs")]).toEqual([false, true]);
});

describe("the hash a VoiceStudio take records", () => {
  it("changes with the direction sent beside the text", () => {
    const text = "Hello.";
    expect(takeHash(text, "voicestudio", "dwarf-male-grim", { dwarf: "[Scottish accent]" }, undefined)).not.toBe(
      takeHash(text, "voicestudio", "dwarf-male-grim", { dwarf: "[neutral]" }, undefined),
    );
  });

  it("changes with the NPC's own direction", () => {
    const text = "Hello.";
    expect(takeHash(text, "voicestudio", "dwarf-male-grim", {}, "[pirate drawl]")).not.toBe(
      takeHash(text, "voicestudio", "dwarf-male-grim", {}, undefined),
    );
  });
});

describe("the turns a VoiceStudio line is sent as", () => {
  // The other providers carry no direction into a stage direction, so the narrator gets none here.
  it("gives the narrator no direction", async () => {
    const { directedTurns } = await import("./files");
    const turns = directedTurns(NARRATED, VOICE, { "narrator-male": "[grave]", gnome: "[squeaky]" }, "[pirate]");
    expect(turns.map((turn) => [turn.speaker, turn.instructions])).toEqual([
      ["npc", "[squeaky] [pirate]"],
      ["narrator", undefined],
      ["npc", "[squeaky] [pirate]"],
    ]);
  });
});
