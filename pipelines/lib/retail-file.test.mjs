import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gzipSync } from "node:zlib";

import { grouped, planVersions, readRetail } from "./retail-file.mjs";

test("only a file that says it is Retail's is read, gzipped or not", async () => {
  const dir = await mkdtemp(join(tmpdir(), "retail-"));
  try {
    await writeFile(join(dir, "a.json"), JSON.stringify({ game: "retail", n: 1 }));
    await writeFile(join(dir, "a.json.gz"), gzipSync(JSON.stringify({ game: "retail", n: 2 })));
    await writeFile(join(dir, "b.json"), JSON.stringify({ entries: [] }));
    assert.equal((await readRetail(join(dir, "a.json"))).n, 1);
    assert.equal((await readRetail(join(dir, "a.json.gz"))).n, 2);
    await assert.rejects(readRetail(join(dir, "b.json")), /Classic's/);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("new words replace the last import's, and go once beneath an edit", () => {
  const row = (id, version, isCurrent, origin, text) => ({ id, version, isCurrent, origin, text });
  const stored = grouped([
    row("same", 1, true, "extracted", "a"),
    row("changed", 1, true, "extracted", "old"),
    row("edited", 2, true, "edited", "mine"),
    row("again", 1, false, "extracted", "a"),
    row("again", 2, true, "edited", "mine"),
  ], (each) => each.id);
  const { write, counts } = planVersions(
    ["new", "same", "changed", "edited", "again"].map((id) => ({ id, text: "a" })), stored,
    { idOf: (each) => each.id, same: (was, next) => was.text === next.text, yields: (was) => was.origin !== "edited" },
  );
  assert.deepEqual(write.map(({ id, version, isCurrent }) => [id, version, isCurrent]),
    [["new", 1, true], ["changed", 2, true], ["edited", 3, false]]);
  assert.deepEqual(counts, { new: 1, changed: 1, kept: 1, unchanged: 2 });
});
