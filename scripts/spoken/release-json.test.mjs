import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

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

test("run as the release workflow runs it, it describes the zip that ships", () => {
  const dir = mkdtempSync(join(tmpdir(), "release-json-"));
  mkdirSync(join(dir, "Spoken"));
  const version = /^## Version:\s*(\S+)/m.exec(readFileSync(join(REPO, "addons/Spoken/Spoken.toc"), "utf8"))[1];
  for (const toc of ["Spoken.toc", "Spoken_TBC.toc", "Spoken_Vanilla.toc"]) {
    writeFileSync(join(dir, "Spoken", toc), readFileSync(join(REPO, "addons/Spoken", toc)));
  }
  const zip = join(dir, `Spoken-${version}.zip`);
  execFileSync("zip", ["-q", "-r", zip, "Spoken"], { cwd: dir });

  const [release] = JSON.parse(execFileSync("node", [join(import.meta.dirname, "release-json.mjs"), zip], { encoding: "utf8" })).releases;
  assert.equal(release.filename, `Spoken-${version}.zip`);
  assert.equal(release.version, version);
  assert.deepEqual([...new Set(release.metadata.map((m) => m.flavor))].sort(), ["bcc", "classic", "forever", "mainline"]);
});
