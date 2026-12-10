import { describe, expect, it } from "vitest";

import { donenessOf, flavorOf, groupOf, playersSay, slotGroups } from "./groups";

// As the roster holds them: a type with no gender names one-word voices and flavors without a gender.
const slot = (name: string, race: string, gender: string | null) => ({ name, race, gender });
const ROSTER = [
  slot("bloodelf-female", "bloodelf", "female"),
  slot("elemental", "elemental", null),
  slot("elemental-earth", "elemental", null),
  slot("elemental-fire", "elemental", null),
  slot("narrator-male", "narrator", "male"),
  slot("nathrezim", "nathrezim", null),
  slot("orc-male", "orc", "male"),
  slot("orc-male-shady", "orc", "male"),
  slot("troll-male-witch-doctor", "troll", "male"),
];

describe("groupOf and flavorOf", () => {
  it.each([
    ["orc-male-shady", "orc-male", "shady"],
    ["orc-male", "orc-male", null],
    ["bloodelf-female", "bloodelf-female", null],
    ["narrator-male", "narrator-male", null],
    ["troll-male-witch-doctor", "troll-male", "witch-doctor"],
    ["nathrezim", "nathrezim", null],
    ["elemental", "elemental", null],
    ["elemental-earth", "elemental", "earth"],
  ])("%s", (name, group, flavor) => {
    expect(groupOf(ROSTER.find((found) => found.name === name)!)).toBe(group);
    expect(flavorOf(name, group)).toBe(flavor);
  });
});

describe("slotGroups", () => {
  it("puts every voice in a group, a type with no gender in one of its own beside its flavors", () => {
    expect(slotGroups(ROSTER).map((group) => ({ ...group, slots: group.slots.map((found) => found.name) }))).toEqual([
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
