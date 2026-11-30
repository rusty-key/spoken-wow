import { describe, expect, it } from "vitest";

import { takeHash } from "./files";
import { spokenHash } from "./spoken-hash";

const NARRATED = "Excellent.\n<He opens the note.>\nThere we are.";
const MARKED = "_gnome-female-1_ One. _narrator-male_ Two.";
const PLAIN = "Excellent.\nThere we are.";
const VOICE = "gnome-female-1";

describe("the hash a quests take records", () => {
  it("is the text's own for a line of one voice, whoever speaks it", () => {
    expect(takeHash(PLAIN, "fish", VOICE, {})).toBe(spokenHash(PLAIN));
    expect(takeHash(PLAIN, "elevenlabs", VOICE, {})).toBe(spokenHash(PLAIN));
  });

  it("is the text's own for a fish.audio line read by one voice, which was always sent bare", () => {
    expect(takeHash("<He nods.>", "fish", VOICE, {})).toBe(spokenHash("<He nods.>"));
    const own = `_${VOICE}_ One. Two.`;
    expect(takeHash(own, "fish", VOICE, {})).toBe(spokenHash(own));
  });

  it("is the text's own for ElevenLabs, several voices or not", () => {
    expect(takeHash(NARRATED, "elevenlabs", VOICE, {})).toBe(spokenHash(NARRATED));
  });

  it("moves for a fish.audio line of several voices, so a take with speaker tags reads as outdated", () => {
    expect(takeHash(NARRATED, "fish", VOICE, {})).not.toBe(spokenHash(NARRATED));
    expect(takeHash(MARKED, "fish", VOICE, {})).not.toBe(spokenHash(MARKED));
  });
});

describe("the hash a VoiceStudio take records", () => {
  it("changes with the direction sent beside the text", () => {
    const text = "Hello.";
    expect(takeHash(text, "voicestudio", "dwarf-male-grim", { dwarf: "[Scottish accent]" })).not.toBe(
      takeHash(text, "voicestudio", "dwarf-male-grim", { dwarf: "[neutral]" }),
    );
  });
});
