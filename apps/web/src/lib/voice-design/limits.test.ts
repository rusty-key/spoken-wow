import { describe, expect, it } from "vitest";

import { parseRemixSettings, promptLengthProblem, promptProblems, recommendedPreview } from "./limits";

const m = (ess: number, decay: number, level: number) => ({ ess, decay, level });

describe("recommendedPreview", () => {
  it("takes the softest s among previews with little room and a full level", () => {
    // Preview 0 is softest but echoes; preview 2 is soft and dry but 7 dB quieter than the loudest.
    expect(recommendedPreview([m(0.01, -12, -14), m(0.18, -20, -12), m(0.02, -21, -19)])).toBe(1);
  });

  it("falls back to the softest s when none passes", () => {
    expect(recommendedPreview([m(0.74, -10, -12), m(0.18, -12, -13), m(0.7, -11, -12)])).toBe(1);
  });

  it("counts a room tail of exactly -17 dB and a level exactly 6 dB down as passing", () => {
    expect(recommendedPreview([m(0.5, -20, -10), m(0.1, -17, -16)])).toBe(1);
  });

  it("recommends nothing without measurements", () => {
    expect(recommendedPreview([null, { ess: 0.1 }, null])).toBeNull();
  });
});

describe("the prompt", () => {
  it("checks the prompt's length as written, with nothing added", () => {
    expect(promptLengthProblem("Hi")).toMatch(/20/);
    expect(promptLengthProblem("x".repeat(1001))).toMatch(/1000/);
    expect(promptLengthProblem("x".repeat(1000))).toBeNull();
  });

  it("names what makes s sounds harsh", () => {
    expect(promptProblems("A troll with crisp, snappy consonants and a hissing voice.")).toEqual({ words: ["crisp", "hissing", "snappy consonants"] });
    expect(promptProblems("A gruff orc.")).toEqual({ words: [] });
  });
});

describe("parseRemixSettings", () => {
  it("keeps the settings given, in range, and leaves the rest to ElevenLabs", () => {
    expect(parseRemixSettings({ promptStrength: 0.2, seed: 3 })).toEqual({ promptStrength: 0.2, guidanceScale: null, loudness: null, seed: 3 });
    expect(parseRemixSettings(undefined)).toEqual({ promptStrength: null, guidanceScale: null, loudness: null, seed: null });
  });

  it("names the setting out of range", () => {
    expect(parseRemixSettings({ promptStrength: 2 })).toMatch(/promptStrength/);
    expect(parseRemixSettings({ loudness: "loud" })).toMatch(/loudness/);
    expect(parseRemixSettings({ seed: 1.5 })).toMatch(/seed/);
    expect(parseRemixSettings({ seed: 4294967296 })).toMatch(/seed/);
    expect(parseRemixSettings({ seed: 4294967295 })).toMatchObject({ seed: 4294967295 });
  });
});
