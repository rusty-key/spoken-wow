import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { effectKeyProblem, EffectsInputError, validateEffects } from "./effects";

describe("voice effects", () => {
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
