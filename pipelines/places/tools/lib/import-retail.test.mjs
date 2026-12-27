import assert from "node:assert/strict";
import { test } from "node:test";

import pg from "pg";

import { importRetail, mintBossId, placeBosses, placeLines } from "../import-retail.mjs";

const url = process.env.DATABASE_URL;
const zone = { kind: "zone", mapID: 2147480001, key: null, name: "Testlands", full: "A made-up land." };
const boss = { id: null, map: 2147480001, key: "made up", position: 1, name: "Made Up", encounterIds: [], text: "Nobody." };

test("a place's key is the one its line id is frozen with", () => {
  const place = { kind: "subzone", mapID: 1, key: "testers rest", name: "The Tester's Rest", full: "Words." };
  assert.equal(placeLines([place])[0].lineId, "s:1:testers rest");
  assert.throws(() => placeLines([{ ...place, key: "The Tester's Rest" }]), /cannot have the key/);
  assert.throws(() => placeLines([place, place]), /twice/);
  assert.throws(() => placeLines([{ ...place, full: "" }]), /has no full/);
});

test("a boss with no encounter keeps its id once the client gives it one, and a renamed one its key", () => {
  const minted = placeBosses([boss], [])[0].id;
  assert.equal(minted, mintBossId(boss.map, "made up"));
  assert.ok(minted < 0 && minted >= -2147483648);
  assert.equal(placeBosses([{ ...boss, id: 7 }], [{ id: minted, map: boss.map, key: "made up" }])[0].id, minted);
  assert.equal(placeBosses([{ ...boss, id: 7, key: "new name" }], [{ id: 7, map: 1, key: "old name" }])[0].key, "old name");
});

test("Retail's places and bosses go in Retail's tables, and edits stand", { skip: !url && "DATABASE_URL is not set" }, async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const db = { query: (...args) => client.query(...args), transaction: (work) => work(client) };
  const instance = { map: boss.map, kind: "world", name: "Test Isles", zone: null, storyMap: null, storyKey: null, position: 1 };
  const document = { places: [zone], instances: [instance], bosses: [boss] };
  const one = async (sql) => (await client.query(sql)).rows;
  try {
    await client.query("begin");
    await importRetail(db, document);
    await client.query(`update "retail"."lore_line" set "origin" = 'edited', "full" = 'Edited.' where "mapID" = ${zone.mapID}`);
    await importRetail(db, document);
    await importRetail(db, document);
    assert.deepEqual(await one(`select "full", "isCurrent" from "retail"."lore_line" where "mapID" = ${zone.mapID} order by "version"`),
      [{ full: "Edited.", isCurrent: true }, { full: zone.full, isCurrent: false }]);
    assert.deepEqual(
      await one(`select l."text", n."name", i."zone" from "retail"."boss" b
                   join "retail"."boss_line" l on l."bossId" = b."id" and l."isCurrent"
                   join "retail"."boss_instance" i on i."map" = b."map"
                   join "retail"."entity_name" n on n."kind" = 'boss' and n."entityId" = b."id"::text and n."isCurrent"
                  where b."map" = ${boss.map}`),
      [{ text: "Nobody.", name: "Made Up", zone: 0 }]);
    assert.deepEqual(await one(`select 1 from "public"."lore_line" where "mapID" = ${zone.mapID}
                                union all select 1 from "public"."boss" where "map" = ${boss.map}`), []);
  } finally {
    await client.query("rollback");
    await client.end();
  }
});
