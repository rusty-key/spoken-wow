// Runs real ffmpeg and oggenc; skipped without them.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { pointerText } from "../lib/clip-pointer.mjs";
import { haveEncoders } from "../lib/ogg.mjs";
import { quietBarks } from "./quiet-barks.mjs";

const skip = (await haveEncoders()) ? false : "needs ffmpeg and oggenc";
let root;

before(() => {
  root = mkdtempSync(join(tmpdir(), "quiet-barks-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

function tone(file) {
  const { status, stderr } = spawnSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", "-ac", "1", ...(file.endsWith(".ogg") ? ["-c:a", "libopus"] : []), file]);
  assert.equal(status, 0, String(stderr));
}

function meanDb(file) {
  const { stderr } = spawnSync("ffmpeg", ["-nostdin", "-i", file, "-af", "volumedetect", "-f", "null", "-"]);
  return Number(/mean_volume: (-?[\d.]+) dB/.exec(String(stderr))[1]);
}

function store(name) {
  const dir = join(root, name);
  mkdirSync(join(dir, "barks"), { recursive: true });
  return dir;
}

for (const format of ["ogg", "mp3"]) {
  test(`a bark in ${format} ships twice more, quieter each time`, { skip }, async () => {
    const dir = store(`real-${format}`);
    tone(join(dir, "barks", `n1.${format}`));
    assert.equal(await quietBarks(dir, { log: () => {} }), 1);
    const full = meanDb(join(dir, "barks", `n1.${format}`));
    // 0.4 of full volume is 8 dB down, 0.2 is 14.
    assert.ok(Math.abs(full - meanDb(join(dir, "barks-mid", `n1.${format}`)) - 8) < 1);
    assert.ok(Math.abs(full - meanDb(join(dir, "barks-far", `n1.${format}`)) - 14) < 1);
  });
}

test("a bark that is a pointer is quietened from its archived clip, and its copies get its length", { skip }, async () => {
  const clip = join(root, "clip.ogg");
  tone(clip);
  const bytes = readFileSync(clip);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const dir = store("pointers");
  writeFileSync(join(dir, "barks", "n1.ogg"), pointerText(sha, bytes.length, "encodings"));
  writeFileSync(join(dir, "durations.json"), JSON.stringify({ "quests/q": 3, "barks/n1": 1 }));
  const archive = createServer((request, response) =>
    request.url === `/encodings/${sha}` ? response.end(bytes) : response.writeHead(404).end());
  await new Promise((resolve) => archive.listen(0, "127.0.0.1", resolve));
  try {
    await quietBarks(dir, { archiveUrl: `http://127.0.0.1:${archive.address().port}`, log: () => {} });
  } finally {
    archive.close();
  }
  assert.ok(meanDb(join(dir, "barks-mid", "n1.ogg")) > meanDb(join(dir, "barks-far", "n1.ogg")));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "durations.json"), "utf8")), {
    "quests/q": 3, "barks/n1": 1, "barks-mid/n1": 1, "barks-far/n1": 1,
  });
});

test("the copies' bytes are the same every run, so an unchanged bark is no new download", { skip }, async () => {
  const dir = store("same");
  tone(join(dir, "barks", "n1.ogg"));
  await quietBarks(dir, { log: () => {} });
  const first = readFileSync(join(dir, "barks-mid", "n1.ogg"));
  await quietBarks(dir, { log: () => {} });
  assert.ok(first.equals(readFileSync(join(dir, "barks-mid", "n1.ogg"))));
});

test("a copy of a bark the store no longer holds goes", { skip }, async () => {
  const dir = store("stale");
  mkdirSync(join(dir, "barks-mid"));
  writeFileSync(join(dir, "barks-mid", "gone.ogg"), "old");
  tone(join(dir, "barks", "n1.ogg"));
  await quietBarks(dir, { log: () => {} });
  assert.deepEqual(readdirSync(join(dir, "barks-mid")), ["n1.ogg"]);
});

test("a store with no barks gets no folders", async () => {
  const dir = join(root, "none");
  mkdirSync(dir);
  assert.equal(await quietBarks(dir, { log: () => {} }), 0);
  assert.deepEqual(readdirSync(dir), []);
});
