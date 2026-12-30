import { describe, expect, it } from "vitest";

import { mintKey, settleKeys } from "./keys";
import type { StoryDoc, StoryDraft } from "./types";

const HEAD = {
  title: "A Tale", teaser: "Once.", teller: "any", kind: "local", length: "short", places: [], races: [], sources: [],
} as const;

type Line = StoryDraft["parts"][number]["lines"][number];

const draft = (...lines: Line[]) =>
  ({ ...HEAD, places: [], races: [], sources: [], parts: [{ title: "One", lines }] }) as StoryDraft;
const stored = (...lines: [string, string][]) => draft(...lines.map(([id, say]) => ({ id, say }))) as StoryDoc;
const say = (text: string, id: string | null = null): Line => ({ id, say: text });

function settle(next: StoryDraft, current: StoryDoc | null, known?: string[]) {
  let count = 0;
  const keys = known ?? current?.parts.flatMap((part) => part.lines.map((line) => line.id)) ?? [];
  const result = settleKeys(next, current, new Set(keys), () => `new0000${++count}`);
  if (!result.ok) return { problems: result.problems.map((problem) => problem.path) };
  const { doc, ...counts } = result.settled;
  return { ids: doc.parts.flatMap((part) => part.lines.map((line) => line.id)), ...counts };
}

describe("settleKeys", () => {
  const abc = stored(["aaaaaaaa", "A"], ["bbbbbbbb", "B"], ["cccccccc", "C"]);

  it("mints every key of a first save", () => {
    expect(settle(draft(say("A"), say("B")), null)).toEqual({
      ids: ["new00001", "new00002"], kept: 0, minted: ["new00001", "new00002"], removed: 0,
    });
  });

  it("keeps the others' keys when a line is put between them", () => {
    expect(settle(draft(say("A"), say("X"), say("B"), say("C")), abc)).toEqual({
      ids: ["aaaaaaaa", "new00001", "bbbbbbbb", "cccccccc"], kept: 3, minted: ["new00001"], removed: 0,
    });
  });

  it("follows lines that moved", () => {
    expect(settle(draft(say("C"), say("A"), say("B")), abc)).toMatchObject({
      ids: ["cccccccc", "aaaaaaaa", "bbbbbbbb"], minted: [],
    });
  });

  it("keeps a reworded line's key only when it is sent", () => {
    expect(settle(draft(say("A"), say("B!", "bbbbbbbb"), say("C")), abc)).toMatchObject({ kept: 3, removed: 0 });
    expect(settle(draft(say("A"), say("B!"), say("C")), abc)).toMatchObject({
      ids: ["aaaaaaaa", "new00001", "cccccccc"], removed: 1,
    });
  });

  it("gives repeated words their keys in order", () => {
    const aye = stored(["aaaaaaaa", "Aye."], ["bbbbbbbb", "Aye."], ["cccccccc", "Aye."]);
    expect(settle(draft(say("Aye."), say("Aye.")), aye)).toMatchObject({ ids: ["aaaaaaaa", "bbbbbbbb"], removed: 1 });
  });

  it("prefers a line of the same kind, and still follows words that changed kind", () => {
    const aye = draft({ id: "aaaaaaaa", emote: "Aye." }, { id: "bbbbbbbb", say: "Aye." }) as StoryDoc;
    expect(settle(draft(say("Aye.")), aye)).toMatchObject({ ids: ["bbbbbbbb"], minted: [], removed: 1 });
    expect(settle(draft({ id: null, yell: "Aye." }, say("Aye.")), aye)).toMatchObject({
      ids: ["aaaaaaaa", "bbbbbbbb"], minted: [], removed: 0,
    });
  });

  it("never gives away a key another line claims, whichever comes first", () => {
    const aye = stored(["aaaaaaaa", "Aye."], ["bbbbbbbb", "Aye."]);
    expect(settle(draft(say("Aye."), say("Aye.", "aaaaaaaa")), aye)).toMatchObject({ ids: ["bbbbbbbb", "aaaaaaaa"] });
    expect(settle(draft(say("Aye.", "bbbbbbbb"), say("Aye.")), aye)).toMatchObject({ ids: ["bbbbbbbb", "aaaaaaaa"] });
  });

  it("keeps the key of a line that changes kind", () => {
    expect(settle(draft({ id: null, emote: "A" }, say("B"), say("C")), abc)).toMatchObject({ kept: 3, minted: [] });
  });

  it("refuses a key the story never had, and one used twice", () => {
    expect(settle(draft(say("A", "zzzzzzzz")), abc)).toEqual({ problems: ["parts[0].lines[0].id"] });
    expect(settle(draft(say("A", "aaaaaaaa"), say("B", "aaaaaaaa")), abc)).toEqual({ problems: ["parts[0].lines[1].id"] });
  });

  it("takes back a key an older version had", () => {
    expect(settle(draft(say("Old", "dddddddd")), abc, ["aaaaaaaa", "bbbbbbbb", "cccccccc", "dddddddd"])).toMatchObject({
      ids: ["dddddddd"],
    });
  });

  it("mints again when a key is taken", () => {
    expect(settle(draft(say("X")), abc, ["new00001"])).toMatchObject({ ids: ["new00002"] });
  });
});

it("mints keys of eight letters and digits", () => {
  for (let i = 0; i < 200; i++) expect(mintKey()).toMatch(/^[a-z0-9]{8}$/);
});
