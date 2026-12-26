import { test } from "node:test";
import assert from "node:assert/strict";

import { packVariants, readerKey, variantFile } from "./infill.mjs";

test("a variant is named by the client's race and class ids", () => {
  assert.equal(readerKey({ race: "undead", class: null }), "r5");
  assert.equal(readerKey({ race: null, class: "druid" }), "c11");
  assert.equal(variantFile(2, { race: "windshaper skyborne", class: "warrior" }), "03-r96c1");
  assert.throws(() => readerKey({ race: "goblin", class: null }), /goblin/);
});

test("a line's variants are packed as the addon reads them, a changed article apart", () => {
  const word = { from: 3, to: 4, start: 1.5, end: 2 };
  const row = packVariants([2], [
    { piece: 1, id: "7", race: "troll", class: null, length: 2.5, spans: [{ ...word, words: "troll.", seconds: 0.4567 }] },
    { piece: 1, id: "8", race: "orc", class: null, length: 2.25, spans: [{ ...word, from: 2, start: 1.25, words: "an orc.", seconds: 0.5 }] },
    { piece: 1, id: "9", race: "tauren", class: null, length: 2, spans: [{ ...word, words: "tauren.", seconds: 0.5 }] },
  ]);
  assert.deepEqual(row.split("\n"), [
    "3",
    "p\t2\t4\t1\t1.5\t2",
    "v\tr8\t7\t2.5\t0.457\ttroll.",
    "v\tr6\t9\t2\t0.5\ttauren.",
    "p\t2\t3\t2\t1.25\t2",
    "v\tr2\t8\t2.25\t0.5\tan orc.",
  ]);
});
