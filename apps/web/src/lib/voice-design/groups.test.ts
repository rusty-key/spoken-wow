import { describe, expect, it } from "vitest";

import { Roster } from "@/lib/voices/roster";

import { donenessOf, flavorOf, groupOf, playersSay, slotGroups } from "./groups";

// As production holds them: a type with no gender names one-word voices and flavors without a gender.
const roster = new Roster({
  races: [
    { key: "orc", genders: ["male"] },
    { key: "troll", genders: ["male"] },
    { key: "bloodelf", genders: ["female"] },
    { key: "nathrezim", genders: [] },
    { key: "elemental", genders: [] },
  ],
  flavors: [
    { race: "orc", gender: "male", flavor: "shady" },
    { race: "elemental", gender: null, flavor: "earth" },
    { race: "elemental", gender: null, flavor: "fire" },
  ],
  voices: [
    { name: "orc-male", race: "orc", gender: "male" },
    { name: "orc-male-shady", race: "orc", gender: "male" },
    { name: "troll-male-witch-doctor", race: "troll", gender: "male" },
    { name: "bloodelf-female", race: "bloodelf", gender: "female" },
    { name: "narrator-male", race: "narrator", gender: "male" },
    { name: "nathrezim", race: "nathrezim", gender: "" },
    { name: "elemental", race: "elemental", gender: "" },
    { name: "elemental-earth", race: "elemental", gender: "" },
    { name: "elemental-fire", race: "elemental", gender: "" },
  ],
  assignments: [],
});

describe("groupOf", () => {
  it.each([
    ["orc-male-shady", "orc-male", "orc", "male", "shady"],
    ["orc-male", "orc-male", "orc", "male", null],
    ["bloodelf-female", "bloodelf-female", "bloodelf", "female", null],
    ["narrator-male", "narrator-male", "narrator", "male", null],
    ["troll-male-witch-doctor", "troll-male", "troll", "male", "witch-doctor"],
    ["nathrezim", "nathrezim", "nathrezim", null, null],
    ["elemental", "elemental", "elemental", null, null],
    ["elemental-earth", "elemental", "elemental", null, "earth"],
  ])("%s", (slot, group, race, gender, flavor) => {
    expect(groupOf(roster, slot)).toEqual({ group, race, gender });
    expect(flavorOf(slot, group)).toBe(flavor);
  });

  it("knows no voice the roster lacks", () => {
    expect(groupOf(roster, "orc-mail")).toBeNull();
  });
});

describe("slotGroups", () => {
  it("puts every voice in a group, a type with no gender in one of its own beside its flavors", () => {
    expect(slotGroups(roster, roster.voiceNames)).toEqual([
      { group: "bloodelf-female", race: "bloodelf", gender: "female", slots: ["bloodelf-female"] },
      { group: "elemental", race: "elemental", gender: null, slots: ["elemental", "elemental-earth", "elemental-fire"] },
      { group: "narrator-male", race: "narrator", gender: "male", slots: ["narrator-male"] },
      { group: "nathrezim", race: "nathrezim", gender: null, slots: ["nathrezim"] },
      { group: "orc-male", race: "orc", gender: "male", slots: ["orc-male", "orc-male-shady"] },
      { group: "troll-male", race: "troll", gender: "male", slots: ["troll-male-witch-doctor"] },
    ]);
  });
});

describe("donenessOf", () => {
  it("is none without a design, pending without a verdict, else the newest verdict", () => {
    expect(donenessOf(null)).toBe("none");
    expect(donenessOf({ reviews: [] })).toBe("pending");
    expect(donenessOf({ reviews: [{ status: "needs-work" }, { status: "good" }] })).toBe("good");
    expect(donenessOf({ reviews: [{ status: "good" }, { status: "needs-work" }] })).toBe("needs-work");
  });
});

describe("playersSay", () => {
  const shown = (fits: number, close: number, off: number, skip = 0) => ({
    isPublic: true,
    showings: [{ counts: { fits, close, off, skip } }, { counts: { fits: 0, close: 0, off: 99, skip: 0 } }],
  });

  it("reads the round players are voting in now, skips aside", () => {
    expect(playersSay([shown(3, 1, 1, 9)])).toBe("fits");
    expect(playersSay([shown(1, 1, 3)])).toBe("off");
    expect(playersSay([shown(2, 1, 2)])).toBe("mixed");
    expect(playersSay([shown(0, 3, 1)])).toBe("mixed");
    expect(playersSay([shown(0, 0, 0, 4)])).toBe("no-votes");
  });

  it("has nothing to say about a slot players do not hear", () => {
    expect(playersSay([])).toBeNull();
    expect(playersSay([{ isPublic: false, showings: [{ counts: { fits: 5, close: 0, off: 0, skip: 0 } }] }])).toBeNull();
  });
});
