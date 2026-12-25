import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { withPackFiles } from "./pack-files.mjs";

const TOC = "## Title: T\n## Version: 1.0.0\n\nData/Sounds.lua\n";
const STAMPED = "## Title: T\n## Version: 1.0.0\n## X-Spoken-Files: 3\n## X-Spoken-FirstFile: Sounds\\1\\a\\01.ogg\n\nData/Sounds.lua\n";
const FILES = ["Sounds/1/b.ogg", "Sounds/1/a/02.ogg", "Sounds/1/a/01.ogg", "Data/Sounds.lua", "Textures/AddonIcon.tga"];

test("every audio file counts, each piece of a cut line too, and nothing else does", () => {
  assert.equal(withPackFiles(TOC, FILES), STAMPED);
});

test("a second stamp replaces the first", () => {
  assert.equal(withPackFiles(STAMPED, FILES), STAMPED);
  assert.equal(withPackFiles(STAMPED, ["Sounds/2.mp3"]).match(/X-Spoken-Files/g).length, 1);
});

test("a pack with no audio names none", () => {
  assert.equal(withPackFiles(TOC, ["Data/Sounds.lua"]), TOC);
});

test("run as the packaging scripts run it, it stamps the folder's .toc", () => {
  const folder = join(mkdtempSync(join(tmpdir(), "pack-files-")), "Pack");
  for (const [path, text] of Object.entries({ "Pack.toc": TOC, ...Object.fromEntries(FILES.map((path) => [path, "x"])), "Sounds/.from-takes": "" })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
  execFileSync("node", [join(import.meta.dirname, "pack-files.mjs"), folder]);
  assert.equal(readFileSync(join(folder, "Pack.toc"), "utf8"), STAMPED);
});
