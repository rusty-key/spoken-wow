import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { CLASS_IDS, RACE_IDS } from "../../../../../scripts/lib/infill.mjs";
import { readersFor } from "./readers";
import { compendiumSides, questSides } from "./sides";
import { CLASSES, RACES } from "./words";

it("says a line for its own side's races, and every class", () => {
  expect(readersFor(["race"], "horde").map(({ race }) => race)).toEqual(["orc", "undead", "tauren", "troll", "windshaper skyborne"]);
  expect(readersFor(["race"], null)).toHaveLength(10);
  expect(readersFor(["class"], "alliance")).toHaveLength(9);
  // Every pair would be ninety recordings of one phrase.
  expect(readersFor(["race", "class"], null)).toEqual(readersFor(["class"], null));
  expect(new Set([...RACES.map((race) => RACE_IDS[race]), 0])).toHaveProperty("size", 11);
  expect(new Set([...CLASSES.map((each) => CLASS_IDS[each]), 0])).toHaveProperty("size", 10);
});

it("reads a side off the Compendium's race bits, past 32 of them", () => {
  const lua = "\tquests = {\n\t\t[2] = { \"A\", races = 8589934770 },\n\t\t[5] = { \"B\", races = 4294967373 },\n\t\t[7] = { \"C\" },\n\t\t[8] = { \"D\", races = 3 },\n\tsorts = {\n";
  expect([...compendiumSides(lua)]).toEqual([[2, "horde"], [5, "alliance"], [7, null], [8, null]]);
});

it("finds the committed quests' sides", async () => {
  const sides = await questSides();
  expect(sides.get(2)).toBe("horde");
  expect(sides.get(6)).toBe("alliance");
  expect(sides.size).toBeGreaterThan(3000);
});
