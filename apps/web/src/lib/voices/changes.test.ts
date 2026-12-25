import { describe, expect, it } from "vitest";

import { voicedBeforeChange } from "./changes";

const changes = new Map([
  ["dwarf-male-guard", { voiceId: "new", changedAt: new Date("2026-12-18T12:00:00Z") }],
  ["narrator-male", { voiceId: "narrator-new", changedAt: new Date("2026-12-18T12:00:00Z") }],
]);
const take = (fields: Partial<Parameters<typeof voicedBeforeChange>[0]>) => ({
  voice: "dwarf-male-guard",
  narratorVoice: null,
  voiceId: "old",
  createdAt: new Date("2026-12-17T00:00:00Z"),
  ...fields,
});

describe("voicedBeforeChange", () => {
  it("outdates a take voiced before the change in another voice", () => {
    expect(voicedBeforeChange(take({}), changes)).toBe(true);
  });

  it("keeps a take in the slot's new voice, and one voiced after the change", () => {
    expect(voicedBeforeChange(take({ voiceId: "new" }), changes)).toBe(false);
    expect(voicedBeforeChange(take({ createdAt: new Date("2026-12-19T00:00:00Z") }), changes)).toBe(false);
  });

  it("keeps a take of a slot that never changed", () => {
    expect(voicedBeforeChange(take({ voice: "gnome-male-standard" }), changes)).toBe(false);
  });

  it("outdates a take whose stage directions the changed narrator read", () => {
    expect(voicedBeforeChange(take({ voice: "gnome-male-standard", narratorVoice: "narrator-male" }), changes)).toBe(true);
  });
});
