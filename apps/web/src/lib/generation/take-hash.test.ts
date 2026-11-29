import { describe, expect, it } from "vitest";

import { takeHash } from "./files";
import { spokenHash } from "./spoken-hash";

const NARRATED = "Excellent.\n<He opens the note.>\nThere we are.";
const MARKED = "_gnome-female-1_ One. _narrator-male_ Two.";
const PLAIN = "Excellent.\nThere we are.";

describe("the hash a quests take records", () => {
  it("is the text's own for a line of one voice, whoever speaks it", () => {
    expect(takeHash(PLAIN, "fish")).toBe(spokenHash(PLAIN));
    expect(takeHash(PLAIN, "elevenlabs")).toBe(spokenHash(PLAIN));
  });

  it("is the text's own for ElevenLabs, several voices or not", () => {
    expect(takeHash(NARRATED, "elevenlabs")).toBe(spokenHash(NARRATED));
  });

  it("moves for a fish.audio line of several voices, so a take with speaker tags reads as outdated", () => {
    expect(takeHash(NARRATED, "fish")).not.toBe(spokenHash(NARRATED));
    expect(takeHash(MARKED, "fish")).not.toBe(spokenHash(MARKED));
  });
});
