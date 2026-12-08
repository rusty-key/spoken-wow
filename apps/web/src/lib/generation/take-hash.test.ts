import { describe, expect, it } from "vitest";

import { takeHash } from "./files";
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
