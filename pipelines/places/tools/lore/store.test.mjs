// Needs DATABASE_URL naming a migrated test database (test-db.mjs); skipped without one.
import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { after, test } from "node:test";

import { seedDatabase } from "../../../lib/test-db.mjs";
import { recordStory } from "../bosses/store.mjs";
import { close } from "../voice/db.mjs";
import { recordRewrite, recordScrape } from "./store.mjs";

const seed = seedDatabase();
const skip = seed ? false : "DATABASE_URL is not set";
after(async () => {
  await close();
  seed?.cleanup();
});

test("a scrape or a rewrite skips a text with a voice direction and records the rest", { skip }, async () => {
  const mapID = randomInt(1e8, 1e9);
  seed.onCleanup(`delete from "lore_line" where "mapID" in (${mapID}, ${mapID + 1})`);
  const entries = (bad, good) => [
    { kind: "zone", mapID, key: null, name: "Xq", full: bad },
    { kind: "zone", mapID: mapID + 1, key: null, name: "Xq", full: good },
  ];
  const live = () => seed.sql(`select "mapID", "full" from "lore_line" where "mapID" in (${mapID}, ${mapID + 1}) and "isCurrent" order by 1`);

  assert.partialDeepStrictEqual(await recordScrape(entries("[whispers] A dry land.", "A wet land.")), { inserted: 1, refused: 1 });
  assert.deepEqual(live(), [[String(mapID + 1), "A wet land."]]);

  await recordScrape(entries("A dry land.", "A wet land."));
  assert.partialDeepStrictEqual(await recordRewrite(entries("[whispers] Dust.", "Rain.")), { inserted: 1, refused: 1 });
  const short = [{ ...entries("Sand.", "")[0], short: "[whispers] Sand." }];
  assert.partialDeepStrictEqual(await recordRewrite(short), { inserted: 0, refused: 1 });
  assert.deepEqual(live(), [[String(mapID), "A dry land."], [String(mapID + 1), "Rain."]]);
});

test("a boss story with a voice direction is refused rather than thrown, so the import goes on", async () => {
  assert.equal(await recordStory({ bossId: -1, lang: "deDE", text: "[ruhig] Der Anführer." }), "refused");
});
