// Needs DATABASE_URL naming a migrated test database (spoken_ci_pin), as an owner that bypasses
// row-level security; skipped without one. The store fixes its language when it loads, so each
// read is its own process.
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

import { seedDatabase } from "../../../lib/test-db.mjs";

const STORE = join(dirname(fileURLToPath(import.meta.url)), "store.mjs");
const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
let lang;
let a;
let b;
let actors;

before(() => {
  if (!seed) return;
  lang = seed.language();
  a = seed.team(lang);
  b = seed.team(lang, { packName: "slug" });
  seed.take({ team: a.id, source: "places", lang, file: "z-1", lineId: "z:1", sha256: "a".repeat(64), shownText: "A" });
  seed.take({ team: b.id, source: "places", lang, file: "z-1", lineId: "z:1", sha256: "b".repeat(64), shownText: "B" });
  actors = seed.team(lang, { packName: "slug", kind: "va" });
  seed.recording({ team: actors.id, source: "places", lang, file: "z-1", lineId: "z:1", sha256: "9".repeat(64), credit: "Ada" });
});

after(() => seed?.cleanup());

const manifest = (env) => fromStore("await store.loadManifest()", env);

function fromStore(expression, env) {
  const script = `const store = await import(${JSON.stringify(STORE)});
                  console.log(JSON.stringify(${expression})); await store.close();`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, SPOKEN_RELEASE_TEAM: "", DATABASE_URL: seed.url, SPOKEN_PLACES_LANG: lang, ...env },
    encoding: "utf8",
  });
  return JSON.parse(out);
}

test("a release reads its own team's live take of a line, not the plain team's", { skip }, () => {
  assert.equal(manifest({ SPOKEN_RELEASE_TEAM: b.id })["z:1"].shownText, "B");
  assert.equal(manifest({ SPOKEN_RELEASE_TEAM: a.id })["z:1"].shownText, "A");
});

test("a voice actor team's release reads its recording of a line, with nothing a generator records", { skip }, () => {
  const record = manifest({ SPOKEN_RELEASE_TEAM: actors.id })["z:1"];
  assert.equal(record.file, "z-1");
  assert.equal(record.durationSec, 2.5);
  for (const field of ["textHash", "chars", "credits", "bytes", "voiceId", "modelId"]) assert.equal(record[field], null, field);
  assert.equal(record.wordTimes, undefined);
  assert.equal(record.shownText, undefined);
});

test("a language only the site knows is refused outside a release", { skip }, () => {
  assert.throws(() => manifest({}), /is not a language/);
});

test("a Retail team's build has Retail's places and words alone; a Classic team's, the committed lore", { skip }, () => {
  const mapID = 900_000_000 + randomInt(1e8);
  const lineId = `z:${mapID}`;
  const retail = seed.team(lang, { packName: "slug", game: "retail" });
  for (const [schema, words] of [["public", "Classic's words."], ["retail", "Retail's words."]]) {
    seed.onCleanup(`delete from "${schema}"."entity_name" where "name" = 'Xq ${mapID}'`);
    seed.onCleanup(`delete from "${schema}"."lore_line" where "lineId" = '${lineId}'`);
    for (const code of ["enUS", lang]) {
      seed.sql(`insert into "${schema}"."lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
                values ('${lineId}', '${code}', 1, true, 'edited', ${mapID}, 'zone', 'Xq ${mapID}', ${seed.lit(words)}, '')`);
    }
  }
  const text = `(await store.loadCurrentLore()).get("${lineId}")`;
  const place = `(await store.loadPlaces()).find((e) => e.mapID === ${mapID}) ?? null`;
  assert.equal(fromStore(text, { SPOKEN_RELEASE_TEAM: retail.id }), "Retail's words.");
  assert.equal(fromStore(text, { SPOKEN_RELEASE_TEAM: a.id }), "Classic's words.");
  assert.deepEqual(fromStore(place, { SPOKEN_RELEASE_TEAM: retail.id }),
    { mapID, key: null, kind: "zone", name: `Xq ${mapID}`, short: "", full: "Retail's words.", source: null });
  // Classic's come from the committed files, which have Durotar and not this test's place.
  assert.equal(fromStore(place, { SPOKEN_RELEASE_TEAM: a.id }), null);
  assert.equal(fromStore("(await store.loadPlaces()).some((e) => e.mapID === 1411)", { SPOKEN_RELEASE_TEAM: a.id }), true);
});
