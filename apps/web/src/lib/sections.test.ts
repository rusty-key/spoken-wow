import { describe, expect, it } from "vitest";

import { isLineSource, isSource } from "./sections";

describe("isSource", () => {
  it("accepts every section, bosses included", () => {
    for (const s of ["quests", "places", "readables", "bosses", "stories"]) expect(isSource(s)).toBe(true);
  });

  it("rejects the retired keys and anything that is not a string", () => {
    for (const s of ["zones", "books", "", undefined, 3]) expect(isSource(s)).toBe(false);
  });
});

describe("isLineSource", () => {
  it("leaves out stories, whose items are not one text each", () => {
    for (const s of ["quests", "places", "readables", "bosses"]) expect(isLineSource(s)).toBe(true);
    for (const s of ["stories", "zones", undefined]) expect(isLineSource(s)).toBe(false);
  });
});
