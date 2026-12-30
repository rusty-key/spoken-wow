import { describe, expect, it } from "vitest";

import { planPhrases, type Measured, type Replaced } from "./phrases";

const word = (from: number, start: number, end: number, kind: Replaced["kind"] = "class"): Replaced => ({ from, to: from + 1, start, end, kind });

/** "Well met, my good adventurer, I have work. It is dangerous." */
const line: Measured = {
  replaced: [word(4, 2, 2.7)],
  times: [0, 0.4, 1.2, 1.5, 2, 3, 3.2, 3.5, 5, 5.3, 5.6],
  silences: [[0.8, 1.15], [2.7, 2.95], [4.2, 4.95]],
  sentences: [4.6],
  duration: 7,
};

describe("planning a take's phrases", () => {
  it("cuts at the pauses around the word, and says which pieces carry a sentence on", () => {
    const { cuts, joined, phrases } = planPhrases(line);
    expect(cuts).toEqual([0.975, 2.825, 4.6]);
    expect(joined).toEqual([1, 2]);
    expect(phrases).toEqual([
      { piece: 1, start: 0.975, end: 2.825, kinds: ["class"], placeholders: [0], window: { start: 0, end: 4.6, from: 0, to: 8 } },
    ]);
  });

  it("goes to the sentence's edge past a quiet that is inside a word", () => {
    const quiet = { ...line, silences: [[0.55, 0.66], [2.7, 2.95], [4.2, 4.95]] as [number, number][] };
    expect(planPhrases(quiet).phrases[0]).toMatchObject({ start: 0, end: 2.825 });
    expect(planPhrases({ ...line, silences: [] })).toMatchObject({ cuts: [4.6], joined: [], phrases: [{ start: 0, end: 4.6 }] });
  });

  it("puts words with no pause between them in one phrase, and others in their own", () => {
    const two = { ...line, replaced: [word(2, 1.2, 1.45, "race"), word(4, 2, 2.7)] };
    expect(planPhrases(two).phrases).toMatchObject([{ kinds: ["race", "class"], placeholders: [0, 1] }]);
    const apart = { ...line, replaced: [word(4, 2, 2.7), word(9, 5.3, 5.55, "race")] };
    expect(planPhrases(apart).phrases).toMatchObject([
      { piece: 1, kinds: ["class"], placeholders: [0] },
      { piece: 3, start: 4.6, end: 7, kinds: ["race"], placeholders: [1] },
    ]);
  });

  it("leaves a clip with no pause whole", () => {
    const short = { ...line, times: [0, 0.5], replaced: [word(1, 0.5, 1.2)], silences: [], sentences: [], duration: 1.3 };
    expect(planPhrases(short)).toEqual({
      cuts: [], joined: [],
      phrases: [{ piece: 0, start: 0, end: 1.3, kinds: ["class"], placeholders: [0], window: { start: 0, end: 1.3, from: 0, to: 2 } }],
    });
  });

  it("never leaves a scrap of a piece beside a phrase", () => {
    const early = { ...line, silences: [[0.2, 0.38], [2.7, 2.95], [4.2, 4.95]] as [number, number][] };
    expect(planPhrases(early).phrases[0].start).toBe(0);
    const late = { ...line, silences: [[0.8, 1.15], [2.7, 2.95]] as [number, number][], sentences: [3] };
    expect(planPhrases(late).phrases[0].end).toBe(3);
  });

  it("leaves no scrap between two phrases", () => {
    const close = {
      ...line,
      replaced: [word(4, 2, 2.7, "race"), word(6, 3.2, 3.45)],
      silences: [[0.8, 1.15], [2.7, 2.95], [3.05, 3.15], [4.2, 4.95]] as [number, number][],
    };
    expect(planPhrases(close)).toMatchObject({ cuts: [0.975, 4.6], phrases: [{ kinds: ["race", "class"], placeholders: [0, 1] }] });
  });

  it("sends the sentence before too when the word opens its own", () => {
    const opening = { ...line, replaced: [word(8, 5, 5.25)] };
    expect(planPhrases(opening).phrases[0].window).toEqual({ start: 0, end: 7, from: 0, to: 11 });
  });

  it("keeps an article that changes with the word inside the phrase", () => {
    const article = { ...line, replaced: [{ ...word(4, 1.5, 2.7), from: 3 }], silences: [[1.75, 1.98], [2.7, 2.95]] as [number, number][] };
    expect(planPhrases(article).phrases[0].start).toBe(0);
  });
});
