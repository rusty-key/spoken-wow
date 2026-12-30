import { describe, expect, it } from "vitest";

import { seesFeature } from "./features";

describe("seesFeature", () => {
  it("shows an unreleased feature to a site admin alone", () => {
    expect(seesFeature("admin", "barks")).toBe(true);
    expect(seesFeature("member", "barks")).toBe(false);
    expect(seesFeature(undefined, "barks")).toBe(false);
  });
});
