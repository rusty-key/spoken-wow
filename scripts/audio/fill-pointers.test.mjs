import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { pointerText } from "../lib/clip-pointer.mjs";
import { fillPointers } from "./fill-pointers.mjs";

test("fills each pointer with the clip it names, and leaves the clips already there", async () => {
  const pack = mkdtempSync(join(tmpdir(), "pack-"));
  mkdirSync(join(pack, "quests", "5-accept"), { recursive: true });
  const sha = createHash("sha256").update("clip").digest("hex");
  const variant = join(pack, "quests", "5-accept", "03-r5.ogg");
  writeFileSync(variant, pointerText(sha, 4, "encodings"));
  writeFileSync(join(pack, "real.ogg"), "OggS");
  const asked = [];
  const fake = async (url) => {
    asked.push(url);
    return new Response("clip");
  };
  assert.equal(await fillPointers(pack, "https://archive.test/", undefined, fake), 1);
  assert.deepEqual(asked, [`https://archive.test/encodings/${sha}`]);
  assert.equal(readFileSync(variant, "utf8"), "clip");
  assert.equal(readFileSync(join(pack, "real.ogg"), "utf8"), "OggS");
});
