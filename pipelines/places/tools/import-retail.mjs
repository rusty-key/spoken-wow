#!/usr/bin/env node
// Retail's place stories, instances and bosses -> Retail's tables (docs/platform/GAMES.md).
//
//   node pipelines/places/tools/import-retail.mjs <file.json[.gz]>

import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { tableOf } from "../../lib/games.mjs";
import { grouped, inBatches, planVersions, readRetail, report } from "../../lib/retail-file.mjs";
import { loadEnvFile } from "./lib/env.mjs";
import { makeShort, normaliseKey } from "./lib/wiki.mjs";
import { close, isEnabled, query, transaction } from "./voice/db.mjs";
import { lineId } from "./voice/naming.mjs";

const t = (table) => tableOf("retail", table);

const need = (row, fields, what) => {
  const missing = fields.filter((field) => row[field] === undefined || row[field] === null || row[field] === "");
  if (missing.length) throw new Error(`${what} has no ${missing.join(", ")}: ${JSON.stringify(row).slice(0, 200)}`);
};

function unique(rows, idOf, what) {
  const seen = new Set();
  for (const row of rows) {
    const id = idOf(row);
    if (seen.has(id)) throw new Error(`${what} ${id} is in the file twice`);
    seen.add(id);
  }
}

export function placeLines(places) {
  const lines = places.map((place) => {
    need(place, ["kind", "mapID", "name", "full"], "a place");
    if (place.kind === "subzone" ? place.key !== normaliseKey(place.key ?? "") || !place.key : place.kind !== "zone" || place.key) {
      throw new Error(`${place.kind} ${place.mapID} cannot have the key ${JSON.stringify(place.key)}`);
    }
    return { ...place, key: place.key ?? null, source: place.source ?? null, lineId: lineId(place), short: makeShort(place.full) };
  });
  unique(lines, (line) => line.lineId, "place");
  return lines;
}

/** A boss the client gives no encounter still needs an id: below zero, where no encounter's is. */
export function mintBossId(map, key) {
  return -(createHash("sha1").update(`${map}:${key}`).digest().readUInt32BE() % 2147483647) - 1;
}

/** The file's bosses with the id and key each is stored under: one the game renamed keeps its key,
 * and one that had no encounter keeps the id it was given then. */
export function placeBosses(bosses, stored) {
  const byId = new Map(stored.map((row) => [row.id, row]));
  const byKey = new Map(stored.map((row) => [`${row.map}:${row.key}`, row]));
  const out = bosses.map((boss) => {
    need(boss, ["map", "key", "name", "position", "encounterIds", "text"], "a boss");
    const was = byId.get(boss.id) ?? byKey.get(`${boss.map}:${boss.key}`);
    return { ...boss, id: was?.id ?? boss.id ?? mintBossId(boss.map, boss.key), key: was?.key ?? boss.key };
  });
  unique(out, (boss) => boss.id, "boss");
  return out;
}

async function importPlaces(db, places) {
  const lines = placeLines(places);
  const { rows } = await db.query(
    `select "id", "lineId", "version", "isCurrent", "origin", "name", "full", "source"
       from ${t("lore_line")} where "lang" = 'enUS'`,
  );
  const { write, counts } = planVersions(lines, grouped(rows, (row) => row.lineId), {
    idOf: (line) => line.lineId,
    same: (row, line) => row.full === line.full && row.name === line.name && row.source === line.source,
    // A place a player's client found has a row with no words until somebody writes them.
    yields: (row) => row.origin === "scraped" || (row.origin === "discovered" && row.full === ""),
  });
  await inBatches(db, "places", write, async (client, batch) => {
    await client.query(
      `update ${t("lore_line")} set "isCurrent" = false
        where "lang" = 'enUS' and "isCurrent" and "lineId" = any($1::text[])`,
      [batch.filter((line) => line.isCurrent).map((line) => line.lineId)],
    );
    await client.query(
      `insert into ${t("lore_line")}
         ("lineId", "version", "isCurrent", "origin", "mapID", "kind", "key", "name", "full", "short", "source")
       select "lineId", "version", "isCurrent", 'scraped', "mapID", "kind", "key", "name", "full", "short", "source"
         from jsonb_to_recordset($1::jsonb) as x ("lineId" text, "version" int, "isCurrent" boolean, "mapID" int,
              "kind" text, "key" text, "name" text, "full" text, "short" text, "source" text)`,
      [JSON.stringify(batch)],
    );
  });
  report("places", counts);
}

async function importNames(db, names) {
  const { rows } = await db.query(
    `select "kind", "entityId", "version", "isCurrent", "origin", "name"
       from ${t("entity_name")} where "lang" = 'enUS' and "kind" in ('boss', 'instance')`,
  );
  const idOf = (row) => `${row.kind}:${row.entityId}`;
  const { write, counts } = planVersions(names, grouped(rows, idOf), {
    idOf,
    same: (row, name) => row.name === name.name,
    yields: (row) => row.origin !== "edited",
  });
  await inBatches(db, "names", write, async (client, batch) => {
    await client.query(
      `update ${t("entity_name")} e set "isCurrent" = false
         from jsonb_to_recordset($1::jsonb) as x ("kind" text, "entityId" text)
        where e."kind" = x."kind" and e."entityId" = x."entityId" and e."lang" = 'enUS' and e."isCurrent"`,
      [JSON.stringify(batch.filter((name) => name.isCurrent))],
    );
    await client.query(
      `insert into ${t("entity_name")} ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
       select "kind", "entityId", 'enUS', "version", "isCurrent", 'extracted', "name"
         from jsonb_to_recordset($1::jsonb) as x ("kind" text, "entityId" text, "version" int, "isCurrent" boolean, "name" text)`,
      [JSON.stringify(batch)],
    );
  });
  report("boss and instance names", counts);
}

async function importBosses(db, instances, fileBosses) {
  for (const row of instances) need(row, ["map", "kind", "name", "position"], "an instance");
  unique(instances, (row) => row.map, "instance");
  const { rows: stored } = await db.query(`select "id", "map", "key" from ${t("boss")}`);
  const bosses = placeBosses(fileBosses, stored);

  await inBatches(db, "instances", instances, (client, batch) => client.query(
    // The column takes no null. An instance with no entrance zone gets its story's, else 0, no zone's id.
    `insert into ${t("boss_instance")} ("map", "kind", "zone", "storyMap", "storyKey", "position")
     select "map", "kind", coalesce("zone", "storyMap", 0), "storyMap", "storyKey", "position"
       from jsonb_to_recordset($1::jsonb) as x ("map" int, "kind" text, "zone" int, "storyMap" int, "storyKey" text, "position" int)
     on conflict ("map") do update set
       "kind" = excluded."kind", "zone" = excluded."zone", "storyMap" = excluded."storyMap",
       "storyKey" = excluded."storyKey", "position" = excluded."position"`,
    [JSON.stringify(batch)],
  ));
  await inBatches(db, "bosses", bosses, (client, batch) => client.query(
    `insert into ${t("boss")} ("id", "map", "key", "position", "encounterIds", "creatureId", "displayId", "zone")
     select "id", "map", "key", "position", "encounterIds", "creatureId", "displayId", "zone"
       from jsonb_to_recordset($1::jsonb) as x ("id" int, "map" int, "key" text, "position" int, "encounterIds" int[],
            "creatureId" int, "displayId" int, "zone" int)
     on conflict ("id") do update set
       "map" = excluded."map", "position" = excluded."position", "encounterIds" = excluded."encounterIds",
       "creatureId" = coalesce(excluded."creatureId", ${t("boss")}."creatureId"),
       "displayId" = coalesce(excluded."displayId", ${t("boss")}."displayId"),
       "zone" = excluded."zone", "retired" = false`,
    [JSON.stringify(batch)],
  ));
  await importNames(db, [
    ...instances.map((row) => ({ kind: "instance", entityId: String(row.map), name: row.name })),
    ...bosses.map((boss) => ({ kind: "boss", entityId: String(boss.id), name: boss.name })),
  ]);

  const { rows } = await db.query(
    `select "bossId", "version", "isCurrent", "origin", "text" from ${t("boss_line")} where "lang" = 'enUS'`,
  );
  const { write, counts } = planVersions(
    bosses.map((boss) => ({ bossId: boss.id, text: boss.text, source: boss.source ?? null })),
    grouped(rows, (row) => row.bossId),
    { idOf: (line) => line.bossId, same: (row, line) => row.text === line.text, yields: (row) => row.origin !== "edited" },
  );
  await inBatches(db, "boss stories", write, async (client, batch) => {
    await client.query(
      `update ${t("boss_line")} set "isCurrent" = false
        where "lang" = 'enUS' and "isCurrent" and "bossId" = any($1::int[])`,
      [batch.filter((line) => line.isCurrent).map((line) => line.bossId)],
    );
    await client.query(
      `insert into ${t("boss_line")} ("bossId", "lang", "version", "isCurrent", "origin", "text", "source")
       select "bossId", 'enUS', "version", "isCurrent", 'rewritten', "text", "source"
         from jsonb_to_recordset($1::jsonb) as x ("bossId" int, "version" int, "isCurrent" boolean, "text" text, "source" text)`,
      [JSON.stringify(batch)],
    );
  });
  report("boss stories", counts);
}

/** `db` is { query, transaction }, as voice/db.mjs exports them. */
export async function importRetail(db, document) {
  await importPlaces(db, document.places);
  await importBosses(db, document.instances, document.bosses);
}

async function main() {
  const [file] = process.argv.slice(2);
  if (!file) throw new Error("usage: import-retail.mjs <file.json[.gz]>");
  await loadEnvFile();
  if (!isEnabled()) throw new Error("set DATABASE_URL: Retail's places live in Postgres");
  await importRetail({ query, transaction }, await readRetail(file));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .catch((error) => {
      console.error(`error: ${error.message}`);
      process.exitCode = 1;
    })
    .finally(close);
}
