import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { applyIcon, iconPath } from "./pack-icon.mjs";

const line = (value) => `## Title: x\n## IconTexture: ${value}\n`;

test("an icon's path is the .toc's, inside the folder", () => {
  assert.equal(iconPath(line("Interface\\AddOns\\F\\Textures\\AddonIcon.tga"), "F"), "Textures/AddonIcon.tga");
  // The client reads a path with no extension as a .tga, and folds case.
  assert.equal(iconPath(line("Interface\\Addons\\f\\icon"), "F"), "icon.tga");
});

test("an icon outside the folder, or none, is no icon of the pack's", () => {
  assert.equal(iconPath("## Title: x\n", "F"), null);
  assert.equal(iconPath(line("Interface\\AddOns\\Other\\icon.tga"), "F"), null);
  assert.equal(iconPath(line("Interface\\AddOns\\F\\..\\Other\\icon.tga"), "F"), null);
  assert.equal(iconPath(line("Interface\\Icons\\INV_Misc_Book_09"), "F"), null);
});

test("the team's icon replaces each folder's own", async () => {
  const dist = mkdtempSync(join(tmpdir(), "icon-"));
  for (const [folder, icon] of [["A", "Textures\\AddonIcon.tga"], ["B", "icon.tga"]]) {
    mkdirSync(join(dist, folder, "Textures"), { recursive: true });
    writeFileSync(join(dist, folder, `${folder}.toc`), line(`Interface\\AddOns\\${folder}\\${icon}`));
  }
  await applyIcon(dist, ["A", "B"], Buffer.from("team"));
  assert.equal(readFileSync(join(dist, "A", "Textures", "AddonIcon.tga"), "utf8"), "team");
  assert.equal(readFileSync(join(dist, "B", "icon.tga"), "utf8"), "team");
});

test("a folder whose .toc names no icon of its own fails the release", async () => {
  const dist = mkdtempSync(join(tmpdir(), "icon-"));
  mkdirSync(join(dist, "A"));
  writeFileSync(join(dist, "A", "A.toc"), "## Title: x\n");
  await assert.rejects(applyIcon(dist, ["A"], Buffer.from("team")), /names no icon/);
});
