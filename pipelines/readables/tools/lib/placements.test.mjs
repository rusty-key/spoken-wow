import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { placementsJson, readPlacements } from "./placements.mjs";

const file = () => join(mkdtempSync(join(tmpdir(), "readables-placements-")), "placements.json");

test("the placements file reads back as it was written, ids keyed as Lua keys them", async () => {
  const places = new Map([["nbook", { type: "other" }], [15, { kind: "carried", type: "note", zones: [1429] }]]);
  const path = file();
  writeFileSync(path, placementsJson(places));
  const read = await readPlacements(path);
  assert.deepEqual(read.get(15), { kind: "carried", type: "note", zones: [1429] });
  assert.deepEqual(read.get("nbook"), { type: "other" });
  assert.ok(placementsJson(places).indexOf('"15"') < placementsJson(places).indexOf('"nbook"'));
});

test("a missing placements file names the command that writes it", async () => {
  await assert.rejects(readPlacements(file()), /make readables-places/);
});
