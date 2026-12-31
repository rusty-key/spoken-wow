#!/usr/bin/env node
// Writes addons/Spoken_Stories/Data/Stories.lua from the story tables.
//
//   node pipelines/places/tools/stories/export.mjs           # write it
//   node pipelines/places/tools/stories/export.mjs --check   # fail if it is out of date, write nothing
//
// The stories are written on the site; the Lua is what the addon ships, committed so the addon builds
// without Postgres. --check is no part of `make check`, which has to pass on clones with no Postgres.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { loadEnvFile } from "../lib/env.mjs";
import { ROOT } from "../lib/wiki.mjs";
import { renderStories, storiesForExport } from "./shape.mjs";
import { close, readVersions, requireDatabase } from "./store.mjs";

// Before anything reads DATABASE_URL.
await loadEnvFile();

const checkOnly = process.argv.includes("--check");
const PATH = join(ROOT, "addons/Spoken_Stories/Data/Stories.lua");

async function main() {
  requireDatabase("stories-export");
  const stories = storiesForExport(await readVersions());
  const text = renderStories(stories);
  if (!checkOnly) {
    await writeFile(PATH, text, "utf8");
    console.log(`wrote ${PATH}: ${stories.length} stories`);
    return;
  }
  const committed = await readFile(PATH, "utf8").catch(() => "");
  if (committed.replace(/\r\n/g, "\n") !== text) {
    console.error("Stories.lua differs from the database: run make stories-export");
    process.exitCode = 1;
  } else {
    console.log("Stories.lua matches the database");
  }
}

try {
  await main();
} catch (err) {
  console.error(`error: ${err.message}`);
  process.exitCode = 1;
} finally {
  await close();
}
