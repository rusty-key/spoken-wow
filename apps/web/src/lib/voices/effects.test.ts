import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { effectFor, effectKeyProblem, EffectsInputError, validateEffects } from "./effects";

describe("voice effects", () => {
  it("takes a slot's own key over its race-gender, and that over its race", () => {
    const map = { scourge: "reverb=-20:60:0.35:3500", "scourge-female": "lowshelf=120:-1.5", "scourge-female-warrior": "double=-15:8:18:27" };
    expect(effectFor(map, "scourge-female-warrior")).toEqual({ key: "scourge-female-warrior", effects: "double=-15:8:18:27" });
    expect(effectFor(map, "scourge-female-magic")).toEqual({ key: "scourge-female", effects: "lowshelf=120:-1.5" });
    expect(effectFor(map, "scourge-male-dark")).toEqual({ key: "scourge", effects: "reverb=-20:60:0.35:3500" });
    expect(effectFor(map, "human-male-standard")).toBeNull();
  });

  it("does not let a race match another race that starts the same way", () => {
    expect(effectFor({ elemental: "lowshelf=120:-1.5" }, "elemental-fire")?.key).toBe("elemental");
    expect(effectFor({ orc: "lowshelf=120:-1.5" }, "orcish-male")).toBeNull();
  });

  it("stores each string in its one spelling and drops an entry left empty", () => {
    expect(validateEffects({ scourge: " lowshelf = 120 : -1.50 ", "scourge-male": "  " })).toEqual({ scourge: "lowshelf=120:-1.5" });
  });

  it("refuses a bad key or a bad string, naming the entry", () => {
    expect(effectKeyProblem("Scourge Male")).toMatch(/not a race/);
    expect(() => validateEffects({ "Scourge Male": "lowshelf=120:-1.5" })).toThrow(EffectsInputError);
    expect(() => validateEffects({ scourge: "echo=-10" })).toThrow(/scourge: unknown step "echo"/);
    expect(() => validateEffects({ scourge: 3 })).toThrow(/must be a string/);
    expect(() => validateEffects(["scourge"])).toThrow(/must be an object/);
  });
});
