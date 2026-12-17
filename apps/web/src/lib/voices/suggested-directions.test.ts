import { describe, expect, it } from "vitest";

import { suggestedDirection } from "./suggested-directions";

describe("suggestedDirection", () => {
  it("suggests by race for every voice of it", () => {
    expect(suggestedDirection("scourge-male-dark")).toBe("slow, flat, hollow, little pitch variation");
    expect(suggestedDirection("scourge-female-standard")).toBe("slow, flat, hollow, little pitch variation");
  });

  it("suggests by slot where one voice of a race needs it and another does not", () => {
    expect(suggestedDirection("furbolg-female")).toBe("raspy, growly, prickly");
    expect(suggestedDirection("furbolg-male")).toBeUndefined();
  });

  it("suggests nothing for a voice that speaks plainly", () => {
    expect(suggestedDirection("human-male-standard")).toBeUndefined();
  });
});
