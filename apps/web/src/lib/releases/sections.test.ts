import { describe, expect, it } from "vitest";

import { RELEASE_NOTES_MAX, releaseNotes } from "./sections";

describe("releaseNotes", () => {
  it("trims a press's notes, and reads blank or missing ones as none", () => {
    expect(releaseNotes("  **New** lines\n")).toBe("**New** lines");
    expect(releaseNotes(" \n ")).toBeNull();
    expect(releaseNotes(undefined)).toBeNull();
    expect(releaseNotes(null)).toBeNull();
  });

  it("refuses notes that are not text, or longer than the Manager keeps", () => {
    expect(releaseNotes(7)).toBeUndefined();
    expect(releaseNotes("x".repeat(RELEASE_NOTES_MAX + 1))).toBeUndefined();
    expect(releaseNotes("x".repeat(RELEASE_NOTES_MAX))).toHaveLength(RELEASE_NOTES_MAX);
  });
});
