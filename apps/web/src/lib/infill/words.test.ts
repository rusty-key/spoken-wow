import { describe, expect, it } from "vitest";

import { classAlone, editsFor, joinAdjacent, kindsIn, placeholdersOf, spanOf, transcriptWith, type Reader } from "./words";

const reader = { race: "orc", class: "mage" };

function said(original: string, shown: string, who: Reader = reader) {
  const placeholders = placeholdersOf(original, shown, null)!;
  return transcriptWith(shown, editsFor(shown, placeholders, who)!);
}

describe("placeholders", () => {
  it("finds the words read in place of $r and $c, and not $n's", () => {
    expect(placeholdersOf("Hail, $n!$B$BA $R and a $c.", "Hail, adventurer!\n\nA Traveler and a adventurer.", null)).toEqual([
      { word: 3, kind: "race", written: "$R" },
      { word: 6, kind: "class", written: "$c." },
    ]);
  });

  it("refuses a take that says other words than the line", () => {
    expect(placeholdersOf("Hail, $c.", "Greetings, adventurer.", null)).toBeNull();
    expect(placeholdersOf("Hail, $c.", "Hail there, adventurer.", null)).toBeNull();
  });

  it("places a line whose stage direction the take leaves out, and one that says it", () => {
    const line = "<The Hero looks you over.>$b$bYou are a $c, no doubt.";
    expect(placeholdersOf(line, "\nYou are a adventurer, no doubt.", null)).toEqual([{ word: 3, kind: "class", written: "$c," }]);
    expect(placeholdersOf(line, "<The Hero looks you over.>\n\nYou are a adventurer, no doubt.", null)).toEqual([
      { word: 8, kind: "class", written: "$c," },
    ]);
  });

  it("reads the side of a $g branch the take was made for", () => {
    expect(placeholdersOf("Well, $glad:young lass;, a $c?", "Well, young lass, a adventurer?", "f")).toEqual([
      { word: 4, kind: "class", written: "$c?" },
    ]);
  });

  it("lists the kinds a line holds", () => {
    expect(kindsIn("$C and $r")).toEqual(["race", "class"]);
    expect(kindsIn("$n")).toEqual([]);
  });
});

describe("the new words", () => {
  it("keeps punctuation and the token's case", () => {
    expect(said("$C, come help.", "Adventurer, come help.")).toBe("Mage, come help.");
    expect(said("Hail, $r!", "Hail, traveler!", { race: "night elf", class: null })).toBe("Hail, night elf!");
  });

  it("corrects the article both ways, inside the replaced words", () => {
    expect(said("Bring a $r here.", "Bring a traveler here.")).toBe("Bring an orc here.");
    expect(said("An $c!", "An adventurer!")).toBe("A mage!");
    const shown = "Bring a traveler here.";
    expect(editsFor(shown, placeholdersOf("Bring a $r here.", shown, null)!, reader)).toEqual([{ from: 1, to: 3, words: ["an", "orc"] }]);
  });

  it("makes only the edits from the one asked for on", () => {
    const shown = "A traveler, a adventurer.";
    const edits = editsFor(shown, placeholdersOf("A $r, a $c.", shown, null)!, { race: "troll", class: "hunter" })!;
    expect(transcriptWith(shown, edits, 1)).toBe("A traveler, a hunter.");
    expect(transcriptWith(shown, edits)).toBe("A troll, a hunter.");
  });

  it("says the class alone, in place of a race right before it", () => {
    const alone = (original: string, shown: string) => {
      const placeholders = classAlone(placeholdersOf(original, shown, null)!);
      return transcriptWith(shown, editsFor(shown, placeholders, { race: null, class: "warrior" })!);
    };
    expect(alone("Greetings, $r $c.", "Greetings, traveler adventurer.")).toBe("Greetings, warrior.");
    expect(alone("You, an $r $c?", "You, an traveler adventurer?")).toBe("You, a warrior?");
    expect(alone("A $c sought you, young $r.", "A adventurer sought you, young traveler.")).toBe("A warrior sought you, young traveler.");
  });

  it("needs a value for every placeholder", () => {
    expect(editsFor("Hail, traveler.", [{ word: 1, kind: "race", written: "$r." }], { race: null, class: "mage" })).toBeNull();
  });
});

describe("a span", () => {
  const times = [0, 0.56, 1.84];
  const starts = [0, 0.46, 1.7];
  it("ends at the pause before the next word", () => {
    expect(spanOf(1, times, starts, [[1.34, 1.87]], 3)).toEqual({ start: 0.46, end: 1.34 });
  });
  it("ends at the next word where the voice runs on, ignoring the word's own stop", () => {
    expect(spanOf(1, times, starts, [[0.6, 0.7]], 3)).toEqual({ start: 0.46, end: 1.7 });
  });
  it("ends at the clip's end for a last word with no pause after it", () => {
    expect(spanOf(2, times, starts, [], 3)).toEqual({ start: 1.7, end: 3 });
  });
});

it("replaces words with nothing between them as one", () => {
  const edits = [
    { from: 1, to: 2, words: ["orc"] },
    { from: 2, to: 3, words: ["mage."] },
    { from: 5, to: 6, words: ["mage"] },
  ];
  const spans = [{ start: 0.7, end: 1 }, { start: 1, end: 1.8 }, { start: 3, end: 3.5 }];
  expect(joinAdjacent(edits, spans)).toEqual({
    edits: [{ from: 1, to: 3, words: ["orc", "mage."] }, edits[2]],
    spans: [{ start: 0.7, end: 1.8 }, spans[2]],
  });
});
