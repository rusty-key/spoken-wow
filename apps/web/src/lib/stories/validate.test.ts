import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { validateStory } from "./validate";

const ZONES = new Map([
  ["The Barrens", 1413],
  ["Durotar", 1411],
  ["Dustwallow Marsh", 1445],
]);

function valid(change: Record<string, unknown> = {}) {
  return {
    title: "A Tale",
    teaser: "It happened once.",
    teller: "horde",
    kind: "local",
    length: "short",
    places: ["The Barrens"],
    races: ["orc"],
    sources: [{ title: "Mankrik", url: "https://warcraft.wiki.gg/wiki/Mankrik" }],
    parts: [{ title: "One", lines: [{ say: "Sit down." }, { emote: "sits." }] }],
    ...change,
  };
}

const line = (value: unknown) => valid({ parts: [{ title: "One", lines: [value, { say: "The end." }] }] });

function paths(input: unknown): string[] {
  const result = validateStory(input, "a-tale", ZONES);
  return result.ok ? [] : result.problems.map((problem) => problem.path);
}

const fixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../../../scripts/fixtures/stories", `${name}.json`), "utf8"));

describe("validateStory", () => {
  it.each(["mankriks-wife", "old-hatreds"])("takes the sample %s unchanged", (name) => {
    expect(validateStory(fixture(name), name, ZONES)).toMatchObject({ ok: true });
  });

  it("turns zone names into map ids and leaves keys to be settled", () => {
    const result = validateStory(fixture("mankriks-wife"), "mankriks-wife", ZONES);
    if (!result.ok) throw new Error("not valid");
    expect(result.draft.places).toEqual([1413]);
    expect(result.draft.parts.flatMap((part) => part.lines).every((each) => each.id === null)).toBe(true);
    expect(result.draft).not.toHaveProperty("id");
  });

  it("refuses an id that is not the address's", () => {
    expect(paths(valid({ id: "another" }))).toEqual(["id"]);
    expect(paths(valid({ id: "a-tale" }))).toEqual([]);
  });

  it("names unknown fields where they are", () => {
    expect(paths(valid({ tittle: "x" }))).toEqual(["tittle"]);
    expect(paths(valid({ parts: [{ title: "One", name: "x", lines: [{ say: "Hi." }] }] }))).toEqual(["parts[0].name"]);
    expect(paths(line({ say: "Hi.", shout: "HI" }))).toEqual(["parts[0].lines[0].shout"]);
    expect(paths(valid({ sources: [{ title: "x", url: "https://x.y", by: "z" }] }))).toEqual(["sources[0].by"]);
  });

  it("counts a line in bytes", () => {
    expect(paths(line({ say: "a".repeat(255) }))).toEqual([]);
    expect(paths(line({ say: "é".repeat(128) }))).toEqual(["parts[0].lines[0]"]);
  });

  const directed = (voiceText: unknown, words: Record<string, string> = { say: "He asks everybody." }) =>
    line({ ...words, voiceText });

  it.each(["[chuckles softly] He asks... EVERYBODY.", "He asks [short pause] everybody!", "[sad][whispers] He asks everybody."])(
    "takes the line's words directed as %s",
    (voiceText) => {
      const result = validateStory(directed(` ${voiceText} `), "a-tale", ZONES);
      expect(result.ok && result.draft.parts[0].lines[0]).toEqual({ id: null, say: "He asks everybody.", voiceText });
    },
  );

  it.each([undefined, null, "", "  ", "He asks everybody."])("stores no voice text for %j, which directs nothing", (voiceText) => {
    const result = validateStory(directed(voiceText), "a-tale", ZONES);
    expect(result.ok && result.draft.parts[0].lines[0]).toEqual({ id: null, say: "He asks everybody." });
  });

  it.each([
    "He asks nobody.",
    "[sighs]",
    "He asks.",
    "He asks ... everybody.",
    "He asks every body.",
    "[sighs He asks everybody.",
    "sighs] He asks everybody.",
    "[] He asks everybody.",
    "[[sighs]] He asks everybody.",
    "<sighs> He asks everybody.",
    "He asks | everybody.",
    "He asks\neverybody.",
    "_orc-male-standard_ He asks everybody.",
    `[${"a".repeat(1000)}] He asks everybody.`,
    7,
  ])("refuses the voice text %j", (voiceText) => {
    expect(paths(directed(voiceText))).toEqual(["parts[0].lines[0].voiceText"]);
  });

  it("refuses voice text on an emote, and names a wrong line once", () => {
    expect(paths(directed("[sighs] nods.", { emote: "nods." }))).toEqual(["parts[0].lines[0].voiceText"]);
    expect(paths(directed("[sighs] Hi.", { say: "[sighs] Hi." }))).toEqual(["parts[0].lines[0]"]);
  });

  it("trims text and refuses a blank line", () => {
    const result = validateStory(line({ say: "  Hi.  " }), "a-tale", ZONES);
    expect(result.ok && result.draft.parts[0].lines[0]).toEqual({ id: null, say: "Hi." });
    expect(paths(line({ say: "   " }))).toEqual(["parts[0].lines[0]"]);
  });

  it.each(["a|b", "a\nb", "a\u0000b", "a\u2028b", "a\tb", "a\u0007b", "\u200b"])("refuses %j in every kind of line", (text) => {
    expect(paths(line({ say: text }))).toEqual(["parts[0].lines[0]"]);
    expect(paths(line({ emote: text }))).toEqual(["parts[0].lines[0]"]);
  });

  it.each(["<sighs> a", "a > b", "$N", "[whispers] a", "a] b", "_orc-male-standard_ a", "_dryad_ a", "...", "?!"])("refuses %s in a voiced line only", (text) => {
    expect(paths(line({ say: text }))).toEqual(["parts[0].lines[0]"]);
    expect(paths(line({ yell: text }))).toEqual(["parts[0].lines[0]"]);
    expect(paths(line({ emote: text }))).toEqual([]);
  });

  it("wants exactly one of say, yell and emote", () => {
    expect(paths(line({ say: "a", emote: "b" }))).toEqual(["parts[0].lines[0]"]);
    expect(paths(line({ id: "k3f9x2ma" }))).toEqual(["parts[0].lines[0]"]);
  });

  it("wants parts, lines and something said", () => {
    expect(paths(valid({ parts: [] }))).toEqual(["parts"]);
    expect(paths(valid({ parts: [{ title: "One", lines: [{ emote: "sits." }] }] }))).toEqual(["parts"]);
    expect(paths(valid({ parts: [{ title: "One", lines: [{ say: "a" }] }, { title: "Two", lines: [] }] }))).toEqual([
      "parts[1].lines",
    ]);
  });

  it("knows its zones", () => {
    expect(paths(valid({ places: ["Nowhere"] }))).toEqual(["places[0]"]);
    expect(paths(valid({ places: [1] }))).toEqual(["places[0]"]);
    const result = validateStory(valid({ places: ["The Barrens", 1413] }), "a-tale", ZONES);
    expect(result.ok && result.draft.places).toEqual([1413]);
  });

  it("wants https sources, and takes none", () => {
    expect(paths(valid({ sources: [{ title: "x", url: "http://x.y" }] }))).toEqual(["sources[0].url"]);
    expect(paths(valid({ sources: [] }))).toEqual([]);
  });

  it("reports every problem at once", () => {
    expect(paths(valid({ title: " ", teller: "elf", places: ["Nowhere"] }))).toEqual(["title", "teller", "places[0]"]);
  });

  it.each([null, [], "x", 3])("refuses %j without throwing", (input) => {
    expect(paths(input)).not.toEqual([]);
  });

  it.each([
    { parts: "x" },
    { parts: [null] },
    { parts: [{ title: "One", lines: [null] }] },
    { places: "The Barrens" },
    { sources: [null] },
    { races: [3] },
  ])("refuses the wrong shape %j without throwing", (change) => {
    expect(paths(valid(change))).not.toEqual([]);
  });
});
