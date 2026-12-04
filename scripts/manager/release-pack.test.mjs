import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import assert from "node:assert/strict";

import { DEVELOPER_LIST, englishFolder } from "../lib/packs.mjs";
import { buildArgs } from "./quests-pack.mjs";
import { releasePlan } from "./release-pack.mjs";
import { stagePack } from "./stage-pack.mjs";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../..");

const actors = (kind) => ({
  id: "0b7e6a3c-1d2f-4a5b-8c9d-0e1f2a3b4c5d", slug: "actors", name: "Actors", official: true, packName: "slug", kind,
  authors: ["Ada"], actors: ["A", "B"],
  language: { code: "enUS", name: "English", native: "English", client: true },
});

/** The .toc stagePack writes for `plan` over the committed English folder. */
async function stagedToc(section, plan) {
  const root = mkdtempSync(join(tmpdir(), "release-pack-"));
  const source = englishFolder(section);
  cpSync(join(REPO, "addons", source, `${source}.toc`), join(root, "addons", source, `${source}.toc`));
  cpSync(join(REPO, DEVELOPER_LIST), join(root, DEVELOPER_LIST));
  mkdirSync(join(root, "addons", source, "Sounds"), { recursive: true });
  mkdirSync(join(root, "addons", source, "Data"), { recursive: true });
  writeFileSync(join(root, "addons", source, "Data/Sounds.lua"), "");
  const staged = await stagePack(section, "enUS", { root, plan, readme: null });
  return readFileSync(join(root, "dist", staged.folder, `${staged.folder}.toc`), "utf8");
}

test("a voice actor team's pack credits the actors whose recordings ship", async () => {
  const plan = releasePlan("places", "enUS", actors("va"));
  assert.equal(plan.toc.actors, "A, B");
  const toc = await stagedToc("places", plan);
  assert.match(toc, /^## X-Spoken-Actors: A, B$/m);
  // Author too, as an acted pack credits them.
  assert.deepEqual(toc.match(/^## Author:.*$/gm), ["## Author: rusty, A, B"]);
  const quests = releasePlan("quests", "enUS", actors("va"));
  for (const { args } of buildArgs("enUS", quests, { changelogVersion: "9.9.9", localeText: "LOCALE_TEXT" })) {
    assert.ok(args.join("\n").includes("--toc-extra\nX-Spoken-Actors=A, B"), args.join(" "));
    assert.ok(args.join("\n").includes("--author\nrusty, A, B"), args.join(" "));
  }
});

test("an AI team's pack names no actors", async () => {
  const plan = releasePlan("places", "enUS", actors("ai"));
  assert.equal(plan.toc.actors, undefined);
  const toc = await stagedToc("places", plan);
  assert.doesNotMatch(toc, /X-Spoken-Actors/);
  assert.deepEqual(toc.match(/^## Author:.*$/gm), ["## Author: rusty"]);
  const quests = releasePlan("quests", "enUS", actors("ai"));
  for (const { args } of buildArgs("enUS", quests, { changelogVersion: "9.9.9" })) assert.ok(!args.includes("--author"));
});
