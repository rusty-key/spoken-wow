import { describe, expect, it } from "vitest";

import { EMPTY_CONTEXT, type Take } from "@/lib/places/catalogue";

import type { VoicedBark } from "./search";
import { search, stateOf } from "./search";

function bark(gameFile: number, type: string, hashes: string[], text = "Mok'ra."): VoicedBark {
  const [race, gender, flavor = null] = type.split("-");
  return {
    id: `n:${gameFile}:${type}`, gameFile, race, gender, flavor, type, kind: "greeting", text,
    version: 1, voice: type, file: `barks/${gameFile}-${type}.mp3`, sets: [57], hashes,
  };
}

function take(textHash: string): Take {
  return { version: 1, file: "f", textHash, chars: 5, credits: null, durationSec: 1, bytes: 1,
    modelId: null, voiceId: null, generatedAt: "2026-11-28T00:00:00Z", takes: 1 };
}

describe("stateOf", () => {
  it("is missing without a take, current when either provider's hash matches, stale otherwise", () => {
    expect(stateOf({ hashes: ["a", "b"], voice: "orc-female-standard" }, undefined)).toBe("missing");
    expect(stateOf({ hashes: ["a", "b"], voice: "orc-female-standard" }, take("b"))).toBe("current");
    expect(stateOf({ hashes: ["a", "b"], voice: "orc-female-standard" }, take("c"))).toBe("stale");
  });

  it("is stale for a type with no voice, which has no hash", () => {
    expect(stateOf({ hashes: [], voice: null }, take("a"))).toBe("stale");
  });

  it("is in no state for a type with no voice and no take, which nobody can generate", () => {
    expect(stateOf({ hashes: [], voice: null }, undefined)).toBeNull();
  });
});

describe("search", () => {
  const entries = [bark(1, "orc-female-standard", ["h1"]), bark(2, "dwarf-male-guard", ["h2"])];

  it("narrows to one type by its place in the type list", () => {
    const result = search(entries, EMPTY_CONTEXT, { mapID: 2 });
    expect(result.lines.map((line) => line.gameFile)).toEqual([2]);
  });

  it("counts a bark with no voice as unwritten, so nothing offers to voice it", () => {
    const silent = { ...bark(3, "human-male-caster", []), voice: null, file: null };
    expect(search([silent], EMPTY_CONTEXT).lines[0].written).toBe(false);
  });
});
