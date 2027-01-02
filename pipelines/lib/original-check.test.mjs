// The queries need DATABASE_URL naming a migrated test database and are skipped without one
// (test-db.mjs); what a release does about a fault needs none.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { after, test } from "node:test";

import { AWAITING_REPAIR, textFaults, verdict } from "./original-check.mjs";
import { releaseClipsSql } from "./release-team.mjs";
import { seedDatabase } from "./test-db.mjs";

const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
after(() => seed?.cleanup());

const ask = (sql) => seed.sql(sql).map(([value]) => value);
const faults = [{ id: "q:1:accept", found: ["[calm]", "[calm]"] }];

test("a fault stops the release and names the line", () => {
  const { stops, message } = verdict("quests", "koKR", faults);
  assert.equal(stops, true);
  assert.match(message, /q:1:accept: \[calm\]$/m);
});

test("a language waiting for its repair is released, and is told of once it is repaired", () => {
  const awaiting = { quests: ["itIT"] };
  assert.equal(verdict("quests", "itIT", faults, awaiting).stops, false);
  assert.match(verdict("quests", "itIT", faults, awaiting).message, /q:1:accept/);
  assert.match(verdict("quests", "itIT", [], awaiting).message, /AWAITING_REPAIR/);
  assert.deepEqual(verdict("quests", "koKR", [], awaiting), { stops: false, message: null });
});

test("no language waits in a section that has none to repair", () => {
  assert.deepEqual(AWAITING_REPAIR.bosses, []);
});

test("originals and the words saved with shipped takes are both read, the game's brackets aside", { skip }, async () => {
  const { sql, lit } = seed;
  const lang = seed.language();
  const team = seed.team(lang);
  const quest = randomInt(1e9, 2e9);
  const line = (event, text, { in: code = lang, origin = "edited" } = {}) =>
    sql(`insert into "quest_line" ("lineId", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText")
         values (${lit(`q:${quest}:${event}`)}, ${lit(code)}, 1, true, ${lit(origin)}, 'quest', ${lit(`${quest}-${event}`)}, ${lit(text)}, '')`);
  seed.onCleanup(`delete from "quest_line" where "lineId" like ${lit(`q:${quest}:%`)}`);
  line("accept", "[calmo] Andate.");
  line("progress", "[Le parole sono sbiadite] Andate.");
  line("progress", "[The words are faded] Go.", { in: "enUS", origin: "extracted" });
  line("complete", "Andate.");
  const take = (event, shownText) =>
    seed.take({ team: team.id, source: "quests", lang, lineId: `q:${quest}:${event}`, file: `quests/${quest}-${event}.mp3`, sha256: "a".repeat(64), shownText });
  take("progress", "[Le parole sono sbiadite] Andate.");
  take("complete", "[ride] Andate.");

  const clips = releaseClipsSql("'quests'", lit(lang));
  assert.deepEqual(await textFaults(ask, { section: "quests", lang, clips }), [
    { id: `q:${quest}:accept`, found: ["[calmo]"] },
    { id: `the recording quests/${quest}-complete.mp3`, found: ["[ride]"] },
  ]);
  assert.equal((await textFaults(ask, { section: "quests", lang, clips, ships: () => false })).length, 1);
});

test("what a player's client sent is the game's own text, and an editor's is not", { skip }, async () => {
  const { sql, lit } = seed;
  const lang = seed.language();
  const id = randomInt(1e9, 2e9);
  seed.onCleanup(`delete from "book_line" where "lineId" like ${lit(`b:${id}%`)}`);
  seed.onCleanup(`delete from "book_page" where "lineId" like ${lit(`b:${id}%`)}`);
  const page = (number, origin, note) => {
    const lineId = `b:${id}${number}`;
    sql(`insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber") values (${lit(lineId)}, ${id + number}, ${lit(String(id))}, ${number})`);
    sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text", "note")
         values (${lit(lineId)}, ${lit(lang)}, 1, true, ${lit(origin)}, 'Libro', '[Le parole sono sbiadite] $gdegno:degna', ${note ? lit(note) : "null"})`);
    return lineId;
  };
  page(1, "contributed", "contribution #12");
  page(2, "edited", "correction from the game, contribution #13");
  const edited = page(3, "edited", null);
  assert.deepEqual(await textFaults(ask, { section: "readables", lang }), [
    { id: edited, found: ["[Le parole sono sbiadite]", "$gdegno:degna"] },
  ]);
});

test("a place ships its short text too, so both are read", { skip }, async () => {
  const { sql, lit } = seed;
  const lang = seed.language();
  const mapID = randomInt(1e8, 1e9);
  seed.onCleanup(`delete from "lore_line" where "mapID" = ${mapID}`);
  sql(`insert into "lore_line" ("lineId", "lang", "version", "isCurrent", "origin", "mapID", "kind", "name", "full", "short")
       values (${lit(`z:${mapID}`)}, ${lit(lang)}, 1, true, 'edited', ${mapID}, 'zone', 'Xq', 'Una terra arida.', '[calmo] Arida.')`);
  assert.deepEqual(await textFaults(ask, { section: "places", lang }), [{ id: `z:${mapID}`, found: ["[calmo]"] }]);
});

test("every section's text can be asked for", { skip }, async () => {
  const lang = seed.language();
  for (const section of Object.keys(AWAITING_REPAIR)) {
    assert.deepEqual(await textFaults(ask, { section, lang, clips: releaseClipsSql(`'${section}'`, `'${lang}'`) }), []);
  }
});
