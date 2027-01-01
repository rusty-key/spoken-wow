// Needs DATABASE_URL naming a migrated test database, as its owner; skipped without one.
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { seedDatabase } from "../../../lib/test-db.mjs";
import { close, readVersions } from "./store.mjs";

const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
const told = `told-${randomUUID().slice(0, 8)}`;
const archived = `gone-${randomUUID().slice(0, 8)}`;

before(() => {
  if (!seed) return;
  for (const id of [told, archived]) {
    // Run last first.
    seed.onCleanup(`delete from "story" where "id" = ${seed.lit(id)}`);
    seed.onCleanup(`delete from "story_version" where "storyId" = ${seed.lit(id)}`);
    seed.sql(`insert into "story" ("id", "archivedAt") values (${seed.lit(id)}, ${id === archived ? "now()" : "null"})`);
    for (const version of [1, 2]) {
      seed.sql(`insert into "story_version" ("storyId", "lang", "version", "isCurrent", "doc", "origin")
                values (${seed.lit(id)}, 'enUS', ${version}, ${version === 1}, '{"title": "${version}"}', 'uploaded')`);
    }
  }
});

after(async () => {
  await close();
  seed?.cleanup();
});

test("every version of a story is read, newest first, and none of an archived one", { skip }, async () => {
  const rows = (await readVersions()).filter((row) => [told, archived].includes(row.story));
  assert.deepEqual(rows.map((row) => [row.story, row.version, row.isCurrent, row.doc.title]), [
    [told, 2, false, "2"],
    [told, 1, true, "1"],
  ]);
});
