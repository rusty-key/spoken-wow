// The Release button runs pack builds on the droplet from the tree assemble-release-tools.sh copies,
// not from a checkout. A file a build reads that the tree lacks passes every other check and then
// stops the release, so this holds the copy list to what the builds name.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const TOP = "addons|apps|docs|pipelines|publishers|scripts";

const list = /^copy=\(\n([\s\S]*?)^\)/m.exec(read("deploy/web/assemble-release-tools.sh"))[1];
const copied = list.replace(/#.*$/gm, "").split(/\s+/).filter(Boolean);
// Named in a module a build loads for something else: a tool outside the release reads or writes them.
const NOT_READ = new Set([
  "addons/Spoken/Data/Dungeons.lua", "addons/Spoken_Bosses/Data/Bosses.lua", "addons/Spoken_Quests/ChatterLines.lua",
  "addons/Spoken_Quests/FollowupText.lua",
]);
const isCopied = (path) => copied.some((entry) => path === entry || path.startsWith(`${entry}/`));

/** The files `path`'s code names: the modules it loads or runs, and the data it reads. */
function named(path) {
  const code = read(path);
  const found = [];
  if (path.endsWith(".py")) {
    for (const [, module] of code.matchAll(/^\s*from (?:tts_cli)?\.(\w+) import/gm)) found.push(`pipelines/quests/tts_cli/${module}.py`);
    for (const [, parts] of code.matchAll(/(?:"\.\.",\s*){3}((?:"[^"]+",?\s*)+)\)/g)) {
      found.push([...parts.matchAll(/"([^"]+)"/g)].map(([, part]) => part).join("/"));
    }
  } else {
    for (const [, spec] of code.matchAll(/(?:from |import\(|new URL\()"(\.[^"]+)"/g)) found.push(relative(ROOT, resolve(ROOT, dirname(path), spec)));
    for (const [, spec] of code.matchAll(new RegExp(`"((?:${TOP})/[^"$]+)"`, "g"))) found.push(spec);
  }
  return found.filter((file) => /\.\w+$/.test(file));
}

function builds() {
  const files = new Map();
  const visit = (path, by) => {
    if (files.has(path)) return;
    files.set(path, by);
    if (/\.(mjs|py)$/.test(path) && existsSync(join(ROOT, path))) for (const file of named(path)) visit(file, path);
  };
  visit("scripts/manager/release.mjs", "the Release button");
  visit("pipelines/quests/cli-main.py", "scripts/manager/quests-pack.mjs");
  return files;
}

const files = builds();

test("the scan follows a release into its builds and their data", () => {
  for (const file of ["pipelines/readables/tools/lib/lookup.mjs", "pipelines/places/tools/bosses/build-lookup.mjs",
    "pipelines/places/tools/stories/build-lookup.mjs",
    "pipelines/quests/tts_cli/build.py", "addons/Spoken_Quests/Data/Compendium.lua"]) assert.ok(files.has(file), file);
});

test("the release tree has every file a pack build names", () => {
  assert.deepEqual([...files].filter(([file]) => !isCopied(file) && !NOT_READ.has(file)).map(([file, by]) => `${file} (${by})`), []);
});

test("every file the release tree copies is in the repo", () => {
  assert.deepEqual(copied.filter((path) => !existsSync(join(ROOT, path))), []);
});

test("a change to a data file the release tree copies deploys", () => {
  const workflow = read(".github/workflows/deploy-web.yaml");
  const paths = [...workflow.slice(0, workflow.indexOf("workflow_dispatch")).matchAll(/^\s+- "([^"]+)"/gm)].map(([, path]) => path);
  const deploys = (file) => paths.some((path) => path === file || (path.endsWith("/**") && file.startsWith(path.slice(0, -2))));
  assert.deepEqual(copied.filter((path) => /^addons\/.*\.lua$/.test(path) && !deploys(path)), []);
});
