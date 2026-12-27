import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { bookInfoJson, readBookInfo } from "./book-info-json.mjs";

const file = () => join(mkdtempSync(join(tmpdir(), "readables-book-info-")), "book-info.json");

test("the book info file reads back as it was written, ids keyed as Lua keys them", async () => {
  const places = new Map([["nbook", { type: "other" }], [15, { kind: "carried", type: "note", zones: [1429] }]]);
  const path = file();
  writeFileSync(path, bookInfoJson(places));
  const read = await readBookInfo(path);
  assert.deepEqual(read.get(15), { kind: "carried", type: "note", zones: [1429] });
  assert.deepEqual(read.get("nbook"), { type: "other" });
  assert.ok(bookInfoJson(places).indexOf('"15"') < bookInfoJson(places).indexOf('"nbook"'));
});

test("a missing book info file names the command that writes it", async () => {
  await assert.rejects(readBookInfo(file()), /make readables-book-info/);
});
