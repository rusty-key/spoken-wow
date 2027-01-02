import { describe, expect, it } from "vitest";

import type { StoryDoc } from "@/lib/stories/types";

import { draftOf, inputOf, moved, settled, slugOf } from "./draft";

const DOC: StoryDoc = {
  title: "Mankrik's Wife",
  teaser: "She fought.",
  teller: "horde",
  kind: "history",
  length: "short",
  places: [1413],
  races: ["orc", "tauren"],
  sources: [{ title: "Wiki", url: "https://example.com/" }],
  parts: [
    { title: "One", lines: [{ id: "aaaaaaaa", say: "Hello." }, { id: "bbbbbbbb", emote: "nods." }] },
    { title: "Two", lines: [{ id: "cccccccc", yell: "Go!" }] },
  ],
};

describe("draft", () => {
  it("gives back the story it was made from", () => {
    expect(inputOf(draftOf(DOC))).toEqual(DOC);
  });

  it("keeps voice text, except an emptied one or an emote's", () => {
    const line = { id: "aaaaaaaa", say: "Hello.", voiceText: "[warmly] Hello." };
    const draft = draftOf({ ...DOC, parts: [{ title: "One", lines: [line] }] });
    expect(inputOf(draft).parts[0].lines).toEqual([line]);
    const [row] = draft.parts[0].lines;
    row.kind = "emote";
    expect(inputOf(draft).parts[0].lines).toEqual([{ id: "aaaaaaaa", emote: "Hello." }]);
    Object.assign(row, { kind: "say", voiceText: " " });
    expect(inputOf(draft).parts[0].lines).toEqual([{ id: "aaaaaaaa", say: "Hello." }]);
  });

  it("sends a new line without an id, and races as separate words", () => {
    const draft = draftOf(null);
    draft.races = " Orc,  night elf ,";
    expect(inputOf(draft)).toMatchObject({ races: ["orc", "night elf"], parts: [{ lines: [{ say: "" }] }] });
    expect(inputOf(draft).parts[0].lines[0]).not.toHaveProperty("id");
  });

  it("takes the ids of a saved story and keeps its rows, so the page does not redraw them", () => {
    const before = draftOf({ ...DOC, parts: [{ title: "One", lines: [{ id: "aaaaaaaa", say: "Hello." }] }] });
    before.parts[0].lines[0].id = null;
    const after = settled(before, { ...DOC, parts: [{ title: "One", lines: [{ id: "dddddddd", say: "Hello." }] }] });
    expect(after.parts[0].lines[0]).toMatchObject({ uid: before.parts[0].lines[0].uid, id: "dddddddd" });
    expect(after.parts[0].uid).toBe(before.parts[0].uid);
  });
});

it("moves an item by one, and not past the ends", () => {
  expect(moved(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
  expect(moved(["a", "b"], 0, -1)).toEqual(["a", "b"]);
  expect(moved(["a", "b"], 1, 1)).toEqual(["a", "b"]);
});

it.each([
  ["Mankrik's Wife", "mankriks-wife"],
  ["  The Señor — of   Fire! ", "the-senor-of-fire"],
  ["!!!", ""],
  [`${"word ".repeat(20)}`, "word-word-word-word-word-word-word-word-word-word-word-word"],
])("proposes an id for %j", (title, id) => {
  expect(slugOf(title)).toBe(id);
});
