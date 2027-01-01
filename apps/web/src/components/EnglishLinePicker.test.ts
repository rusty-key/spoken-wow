import { describe, expect, it } from "vitest";

import { matchingEnglishLines } from "./EnglishLinePicker";

const line = (lineId: string, english: string, current: string | null = null) => ({ lineId, english, current, wordings: current === null ? [] : [current], stamp: null });
const LINES = [line("g:a", "Yes, the one he serves is anathema to us."), line("g:b", "Well met, $n.", "잘 만났습니다."), line("g:c", "He serves no one.")];
const ids = (typed: string) => matchingEnglishLines(LINES, typed).map(({ lineId }) => lineId);

describe("matchingEnglishLines", () => {
  it("keeps every line, in order, while nothing is typed", () => {
    expect(ids("  ")).toEqual(["g:a", "g:b", "g:c"]);
  });

  it("finds a line by any of its words, in any order and case", () => {
    expect(ids("SERVES he")).toEqual(["g:a", "g:c"]);
    expect(ids("anathema serves")).toEqual(["g:a"]);
  });

  it("finds a translated line by its translation", () => {
    expect(ids("만났습니다")).toEqual(["g:b"]);
  });
});
