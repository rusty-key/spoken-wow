// Needs DATABASE_URL naming a migrated test database (spoken_ci_pin), as an owner that bypasses
// row-level security; skipped without one.
import { randomInt } from "node:crypto";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { seedDatabase } from "../../../lib/test-db.mjs";
import { close, readBosses, readLiveTakes, readNames, readStories } from "./store.mjs";

const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
let lang;
let a;
let b;
let actors;
let lineId;

before(() => {
  if (!seed) return;
  lang = seed.language();
  a = seed.team(lang);
  b = seed.team(lang, { packName: "slug" });
  actors = seed.team(lang, { packName: "slug", kind: "va" });
  const map = 900_000_000 + randomInt(1e8);
  lineId = `boss:${map}:boss`;
  seed.take({ team: a.id, source: "bosses", lang, file: `boss-${map}`, lineId, sha256: "a".repeat(64), shownText: "A" });
  seed.take({ team: b.id, source: "bosses", lang, file: `boss-${map}`, lineId, sha256: "b".repeat(64), shownText: "B" });
  seed.recording({ team: actors.id, source: "bosses", lang, file: `boss-${map}`, lineId, sha256: "9".repeat(64), credit: "Ada" });
});

after(async () => {
  delete process.env.SPOKEN_RELEASE_TEAM;
  await close();
  seed?.cleanup();
});

test("a release reads its own team's live boss takes; a build outside one, the plain team's", { skip }, async () => {
  process.env.SPOKEN_RELEASE_TEAM = b.id;
  assert.deepEqual((await readLiveTakes(lang)).map((take) => [take.lineId, take.text]), [[lineId, "B"]]);
  delete process.env.SPOKEN_RELEASE_TEAM;
  assert.deepEqual((await readLiveTakes(lang)).map((take) => [take.lineId, take.text]), [[lineId, "A"]]);
});

test("a voice actor team's release reads its recordings, which carry no words of their own", { skip }, async () => {
  process.env.SPOKEN_RELEASE_TEAM = actors.id;
  assert.deepEqual(
    (await readLiveTakes(lang)).map(({ lineId, durationSec, wordTimes, spokenHash, text }) => ({ lineId, durationSec, wordTimes, spokenHash, text })),
    [{ lineId, durationSec: 2.5, wordTimes: null, spokenHash: null, text: null }],
  );
  delete process.env.SPOKEN_RELEASE_TEAM;
});

test("a release reads its game's bosses, names and stories, though both games have the boss", { skip }, async () => {
  const id = 900_000_000 + randomInt(1e8);
  const retail = seed.team(lang, { packName: "slug", game: "retail" });
  for (const [schema, words] of [["public", "Classic's."], ["retail", "Retail's."]]) {
    seed.sql(`insert into "${schema}"."boss_instance" ("map", "kind", "zone", "position") values (${id}, 'dungeon', 1, ${id})`);
    seed.onCleanup(`delete from "${schema}"."boss_instance" where "map" = ${id}`);
    seed.sql(`insert into "${schema}"."boss" ("id", "map", "key", "position", "encounterIds", "retired") values (${id}, ${id}, 'twin', 1, '{}', ${schema === "public"})`);
    seed.onCleanup(`delete from "${schema}"."boss" where "id" = ${id}`);
    seed.sql(`insert into "${schema}"."boss_line" ("bossId", "lang", "version", "isCurrent", "origin", "text") values (${id}, '${lang}', 1, true, 'edited', ${seed.lit(words)})`);
    seed.onCleanup(`delete from "${schema}"."boss_line" where "bossId" = ${id}`);
  }
  for (const [schema, name] of [["public", "Classic's name"], ["retail", "Retail's name"]]) {
    seed.sql(`insert into "${schema}"."entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name") values ('boss', '${id}', '${lang}', 1, true, 'edited', ${seed.lit(name)})`);
    seed.onCleanup(`delete from "${schema}"."entity_name" where "kind" = 'boss' and "entityId" = '${id}'`);
  }
  const twin = `boss:${id}:twin`;
  for (const team of [b, retail]) seed.take({ team: team.id, source: "bosses", lang, file: `twin-${id}`, lineId: twin, sha256: "c".repeat(64) });
  for (const [team, words, name, retired] of [[b, "Classic's.", "Classic's name", true], [retail, "Retail's.", "Retail's name", false]]) {
    process.env.SPOKEN_RELEASE_TEAM = team.id;
    assert.equal((await readLiveTakes(lang)).find((take) => take.lineId === twin).text, words);
    assert.equal((await readNames("boss")).get(String(id)).get(lang), name);
    assert.equal((await readStories()).get(id).get(lang).text, words);
    assert.deepEqual((await readBosses({ includeRetired: true })).filter((boss) => boss.id === id).map((boss) => boss.retired), [retired]);
  }
  delete process.env.SPOKEN_RELEASE_TEAM;
});
