import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { tocVersion } from "../manager/pack-version.mjs";
import { releaseJson } from "./release-json.mjs";

const REPO = join(import.meta.dirname, "../..");

test("every client a .toc names gets the flavor WowUp asks for", () => {
  assert.deepEqual(releaseJson("Spoken-1.0.0.zip", "1.0.0", ["## Interface: 16001, 120105, 120107\r\n", "## Interface: 20506\n", "## Interface: 11509\n"]), {
    releases: [
      {
        name: "Spoken",
        version: "1.0.0",
        filename: "Spoken-1.0.0.zip",
        nolib: false,
        metadata: [
          { flavor: "forever", interface: 16001 },
          { flavor: "mainline", interface: 120105 },
          { flavor: "mainline", interface: 120107 },
          { flavor: "bcc", interface: 20506 },
          { flavor: "classic", interface: 11509 },
        ],
      },
    ],
  });
});

test("an interface of no known client is an error, not a wrong flavor", () => {
  assert.throws(() => releaseJson("Spoken-1.0.0.zip", "1.0.0", ["## Interface: 99999\n"]), /99999/);
  assert.throws(() => releaseJson("Spoken-1.0.0.zip", "1.0.0", ["## Title: Spoken\n"]), /Interface/);
});

const VERSION = tocVersion(readFileSync(join(REPO, "addons/Spoken/Spoken.toc"), "utf8"));

/** `extra` adds .toc files, by name, to the addon's own. */
function distWith(extra = {}) {
  const dist = mkdtempSync(join(tmpdir(), "release-json-"));
  mkdirSync(join(dist, "Spoken"));
  for (const name of readdirSync(join(REPO, "addons/Spoken")).filter((name) => name.endsWith(".toc"))) {
    cpSync(join(REPO, "addons/Spoken", name), join(dist, "Spoken", name));
  }
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dist, "Spoken", name), text);
  const zip = join(dist, `Spoken-${VERSION}.zip`);
  execFileSync("zip", ["-q", "-r", zip, "Spoken"], { cwd: dist });
  return { dist, zip };
}

test("run as the release workflow runs it, it describes the zip that ships", () => {
  const { zip } = distWith();
  const [release] = JSON.parse(execFileSync("node", [join(import.meta.dirname, "release-json.mjs"), zip], { encoding: "utf8" })).releases;
  assert.equal(release.filename, `Spoken-${VERSION}.zip`);
  assert.equal(release.version, VERSION);
  assert.deepEqual([...new Set(release.metadata.map((m) => m.flavor))].sort(), ["bcc", "classic", "forever", "mainline"]);
});

test("release.sh refuses a client WowUp has no flavor for before it uploads anything", () => {
  const { dist } = distWith({ "Spoken_Unknown.toc": "## Interface: 99999\n" });
  const run = spawnSync(join(import.meta.dirname, "release.sh"), ["--dry-run"], { encoding: "utf8", env: { ...process.env, DIST: dist } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /99999/);
  assert.equal(run.stdout, "");
});
