import { describe, expect, it } from "vitest";

import { directionParts, sameWords, spokenWords } from "./directions-text";

describe("spokenWords", () => {
  it("leaves out tags, case and punctuation, so stress in capitals and a dash for a break still match", () => {
    expect(spokenWords("[thick Scottish accent] [weary] Aye... the mines are DEEP — [long pause] too deep.")).toEqual([
      "aye",
      "the",
      "mines",
      "are",
      "deep",
      "too",
      "deep",
    ]);
  });

  it("keeps an apostrophe inside a word and letters of any script", () => {
    expect(spokenWords("Don't [scoffs] 'Hör zu'!")).toEqual(["don't", "hör", "zu"]);
  });
});

describe("sameWords", () => {
  it("accepts a line with only tags and punctuation added", () => {
    expect(sameWords("[grudging] Fine. [sighs] Take it.", "Fine, take it.")).toBe(true);
  });

  it("reads a typographic apostrophe as the plain one", () => {
    expect(sameWords("[warm] Don’t go.", "Don't go.")).toBe(true);
    expect(sameWords("N’oublie pas.", "N'oublie pas.")).toBe(true);
  });

  it("refuses a changed, dropped or added word", () => {
    expect(sameWords("[warm] Fine, take them.", "Fine, take it.")).toBe(false);
    expect(sameWords("Take it.", "Fine, take it.")).toBe(false);
    expect(sameWords("Fine, just take it.", "Fine, take it.")).toBe(false);
  });
});

describe("directionParts", () => {
  it("splits the line into its tags and the words between them, in order", () => {
    expect(directionParts("[weary] Aye, [long pause] deep.")).toEqual([{ tag: "[weary]" }, { words: " Aye, " }, { tag: "[long pause]" }, { words: " deep." }]);
  });

  it("reads a line with no tags as words alone", () => {
    expect(directionParts("Halt.")).toEqual([{ words: "Halt." }]);
  });
});
