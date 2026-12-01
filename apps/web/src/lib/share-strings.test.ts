import { describe, expect, it } from "vitest";

import { liveHeap } from "./heap-testing";
import { shareStrings } from "./share-strings";

/** Equal text as separate strings, the way each row pg parses carries its own copy. */
const copyOf = (text: string) => Buffer.from(text).toString();

describe("shareStrings", () => {
  it("keeps one copy of text many rows repeat", () => {
    const text = "Lok'tar, friend. ".repeat(60);
    const before = liveHeap();
    const rows = Array.from({ length: 20_000 }, (_, i) => ({
      id: i,
      text: copyOf(text),
      english: { npcName: copyOf(text) },
    }));
    shareStrings(rows);
    const retained = liveHeap() - before;
    expect(rows[19_999].text).toBe(text);
    expect(rows[19_999].english.npcName).toBe(text);
    // Two copies per row would be 40 MB.
    expect(retained).toBeLessThan(8_000_000);
  });

  it("leaves values other than strings alone", () => {
    const rows = [{ n: 1, flag: true, none: null, list: ["a"] }];
    shareStrings(rows);
    expect(rows).toEqual([{ n: 1, flag: true, none: null, list: ["a"] }]);
  });
});
