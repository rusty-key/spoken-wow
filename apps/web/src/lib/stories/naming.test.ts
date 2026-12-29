import { describe, expect, it } from "vitest";

import { isStoryId, parseStoryLineId, storyClipFile, storyClipId, storyLineId } from "./naming";

describe("story ids", () => {
  it("names a line, its clips and their files", () => {
    expect(storyLineId("mankriks-wife", "k3f9x2ma")).toBe("st:mankriks-wife:k3f9x2ma");
    expect(storyClipId("mankriks-wife", "k3f9x2ma", "orc", "male")).toBe("st:mankriks-wife:k3f9x2ma:orc-male");
    expect(storyClipFile("mankriks-wife", "k3f9x2ma", "orc", "male")).toBe("mankriks-wife/k3f9x2ma-orc-male");
  });

  it("reads a line id and a clip id back", () => {
    expect(parseStoryLineId("st:mankriks-wife:k3f9x2ma:scourge-female")).toEqual({
      story: "mankriks-wife",
      key: "k3f9x2ma",
      teller: { race: "scourge", gender: "female" },
    });
    expect(parseStoryLineId("st:mankriks-wife:k3f9x2ma")).toEqual({
      story: "mankriks-wife",
      key: "k3f9x2ma",
      teller: null,
    });
  });

  it.each(["st:x", "st:../x:k3f9x2ma", "st:a:short", "boss:1:x", "st:a:k3f9x2ma:orc", "st:generate:k3f9x2ma"])(
    "refuses %s",
    (id) => expect(parseStoryLineId(id)).toBeNull(),
  );

  it.each(["generate", "tellers", "recorded", "A", "a--b", "-a", "a-", "", "a".repeat(65)])(
    "does not take %s as a story id",
    (id) => expect(isStoryId(id)).toBe(false),
  );

  it.each(["a", "mankriks-wife", "a".repeat(64)])("takes %s as a story id", (id) => expect(isStoryId(id)).toBe(true));
});
