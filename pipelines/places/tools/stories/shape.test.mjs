import test from "node:test";
import assert from "node:assert/strict";

import { renderStories, storiesForExport } from "./shape.mjs";

const doc = (lines, over = {}) => ({
  title: "The Wolf",
  teaser: "A \"wolf\" by the road.",
  teller: "horde",
  kind: "local",
  length: "short",
  places: [1411],
  races: ["orc", "undead", "scourge"],
  sources: [{ title: "Wolf", url: "https://example.org/Wolf" }],
  parts: [{ title: "Dusk", lines }],
  ...over,
});
const row = (version, lines, over = {}) => ({ story: "wolf", lang: "enUS", version, isCurrent: false, doc: doc(lines), ...over });

test("a story is written as the addon reads it", () => {
  const lua = renderStories(storiesForExport([
    row(1, [{ id: "aaaaaaaa", emote: "nods." }, { id: "bbbbbbbb", say: "A wolf." }, { id: "cccccccc", yell: "Run!" }], { isCurrent: true }),
  ]));
  assert.match(lua, /\["wolf"\] = \{\n\t\tteller = "horde", kind = "local", length = "short",/);
  assert.match(lua, /zones = \{ 1411 \},/);
  assert.match(lua, /sources = \{ \{ "Wolf", "https:\/\/example.org\/Wolf" \} \},/);
  assert.match(lua, /teaser = "A \\"wolf\\" by the road.",/);
  assert.match(lua, /\{ "aaaaaaaa", emote = "nods." \},\n\t+\{ "bbbbbbbb", say = "A wolf." \},\n\t+\{ "cccccccc", yell = "Run!" \},/);
});

test("a race is written as the client names it, once", () => {
  assert.match(renderStories(storiesForExport([row(1, [], { isCurrent: true })])), /races = \{ "orc", "scourge" \},/);
});

test("a line keeps every other wording it has had, newest first, wherever it stood", () => {
  const [story] = storiesForExport([
    row(4, [{ id: "bbbbbbbb", say: "Now." }, { id: "aaaaaaaa", say: "First." }], { isCurrent: true }),
    row(3, [{ id: "aaaaaaaa", say: "First!" }, { id: "bbbbbbbb", say: "Now." }]),
    row(2, [{ id: "aaaaaaaa", say: "First." }, { id: "bbbbbbbb", say: "Newer." }, { id: "dddddddd", say: "Gone." }]),
    row(1, [{ id: "bbbbbbbb", say: "Older." }]),
  ]);
  assert.deepEqual(story.texts[0].was, { bbbbbbbb: ["Newer.", "Older."], aaaaaaaa: ["First!"] });
  assert.match(renderStories([story]), /\{ "bbbbbbbb", say = "Now.", was = \{ "Newer.", "Older." \} \},/);
});

test("a restored version is the current one, and a later one an older wording", () => {
  const [story] = storiesForExport([
    row(2, [{ id: "aaaaaaaa", say: "Worse." }]),
    row(1, [{ id: "aaaaaaaa", say: "Better." }], { isCurrent: true }),
  ]);
  assert.equal(story.texts[0].doc.parts[0].lines[0].say, "Better.");
  assert.deepEqual(story.texts[0].was, { aaaaaaaa: ["Worse."] });
});

test("an emote has no older wordings: it is matched only as it was acted", () => {
  const [story] = storiesForExport([
    row(2, [{ id: "aaaaaaaa", emote: "nods." }], { isCurrent: true }),
    row(1, [{ id: "aaaaaaaa", emote: "waves." }]),
  ]);
  assert.deepEqual(story.texts[0].was, {});
});

test("English comes first, whatever the other languages, and is required", () => {
  const german = row(1, [], { lang: "deDE", isCurrent: true });
  assert.deepEqual(storiesForExport([german, row(1, [], { isCurrent: true })])[0].texts.map((text) => text.lang), ["enUS", "deDE"]);
  assert.throws(() => storiesForExport([german]), /wolf has no English/);
});

test("no stories make an empty table", () => {
  assert.match(renderStories([]), /\nSpokenStories = \{\n\}\n$/);
});
