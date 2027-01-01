// book_page + a TrinityCore world DB + the client's map tables + quest_line ->
// addons/Spoken_Readables/Data/BookInfo.lua and pipelines/readables/book-info.json.
//
// Where each readable is, for Azeroth's Compendium: those standing in the world (a plaque, a
// book on a shelf) in the zones their objects are spawned in, and those carried (a letter, a
// note) in the zones of what gives them -- a creature that drops one, a quest that hands it
// over, a chest, a vendor, a fishing pool -- with up to SOURCES of those named for the page.
// A readable given in more than WIDE zones (a rogue's pickpocketed letter, the Librams) is
// not listed under each: it is "found across Azeroth".
//
// And what each is (typeOf, in lib/book-info.mjs): a book, a journal, a letter, a gravestone, a
// picture with no words, by its title, its words and its item's icon.
//
// The world DB is TrinityCore's schema, as the Forever repack ships it, not the vmangos dump
// extract.mjs reads: vmangos runs in Docker on the machine that has it, and this was written
// where the repack ran instead. Its own PLACES_MYSQL_* variables, so the two never mix up
// which database they read. Zones come from where each spawn stands: the area the server's own
// map files put the point in (PLACES_MAPS), up to its zone through the client's AreaTable and
// UiMapAssignment (wago.tools), because the server leaves its zone columns at 0. A dungeon is
// under the zone its entrance is in (INSTANCE_ZONE, pipelines/lib/dungeons.json), and a readable
// had inside a dungeon or raid names it (`dungeons`, or `alsoDungeons` where the zone around it has
// the readable outside too), so the Compendium files it under the dungeon's card as the Quests tab
// files that dungeon's quests, by the same maps
// (Spoken's Data/Dungeons.lua names them).
//
// The books are the corpus's, from Postgres, in any language: a minted book or one with no English
// page is placed from the item or object a player read it from. BookInfo.lua holds the books
// Books.lua has, those with an English page; book-info.json holds every book's place, for the
// voice pack of a book with none.
//
// Committed, as Books.lua is: the addon builds on a clone with no database.
//
// --no-db needs Postgres alone: every book book-info.json has keeps its place, and a book a player
// has contributed since is listed under the origin not known until a run with the world DB.

import { execFileSync } from "node:child_process";

import mysql from "mysql2/promise";
import pg from "pg";

import { instanceZones, loadDungeons } from "../../lib/dungeons.mjs";
import { loadEnv } from "../../lib/env.mjs";
import { FOREVER_BUILD, wagoTable } from "../../lib/wago.mjs";
import { areaReader } from "./lib/area.mjs";
import { corpusSql, mergedSql } from "./lib/corpus.mjs";
import { booksOf, compareIds, luaTableId } from "./lib/lua.mjs";
import {
  addSpots, bookOwners, cannotBeHad, corpusQuestsSql, foreverQuests, isTemplateCopy, keptPlaces, placeBook,
  provingQuests, typeOf, unplacedPlace,
} from "./lib/book-info.mjs";
import { readBookInfo } from "./lib/book-info-json.mjs";
import { spokenText } from "./lib/text.mjs";
import { writeBookInfo } from "./lib/write-book-info.mjs";

await loadEnv("readables");

// Forever's client, not Era's: Era's 1.15.9 also carries Season of Discovery and anniversary
// items, and one that shares a vanilla page id lent that book its sources and zones.
const BUILD = process.env.PLACES_BUILD ?? FOREVER_BUILD;
const MAPS = process.env.PLACES_MAPS ?? "C:/Forever/ForeverRepack/data/maps";
const WIDE = 8;

// The dungeons, halls and battlegrounds, under the zone their entrance is in. The battlegrounds are
// zones of their own: Forever's client files them as orphan maps, not zones, so nothing else would
// place Alterac Valley's Rock of Durotan. Only the dungeons and raids are a readable's `dungeons`;
// another instance (a battleground, a PvP hall) stays its zone's.
const INSTANCE_ZONE = instanceZones();
// A map under `instances` too (the Excavation Site) is its zone's, as the quests' exporter files it.
const { dungeons: ALL_DUNGEONS, instances: NOT_DUNGEONS } = loadDungeons();
const DUNGEONS = Object.fromEntries(Object.entries(ALL_DUNGEONS).filter(([map]) => !NOT_DUNGEONS[map]));
// Text objects the server has and never spawns, placed by hand: the nameplates in Blackrock
// Depths' Dark Keeper vault.
const UNSPAWNED = { "Dark Keeper Nameplate": 230 };
// Text objects that place no readable, by entry: the Undercity's "Book" (678602) opens the Libram
// of Rumination's second page, and would make that Libram, dropped across Azeroth, a book on an
// Undercity shelf.
const NOT_PLACING = new Set([678602]);
// Sources the world DB cannot see, by book id: an item a spell or a machine makes, a quest whose
// giver it does not spawn. Each names a quest or an object, checked against the world DB, and
// the zones, where the object's spawns do not give them.
const SOURCES_BY_HAND = {
  394: [{ how: "quest", quest: 1016, zones: [1440] }], // Divined Scroll: the Divining Scroll, used in Ashenvale
  1171: [{ how: "quest", quest: 2944, zones: [1425] }], // Snapshot of Gammerita: taken in the Hinterlands
  // Gnomeregan's punch cards, each made from the one before at a Matrix Punchograph.
  1191: [{ how: "object", object: 142345 }], // 3005-A
  1192: [{ how: "object", object: 142475 }], // 3005-B
  1193: [{ how: "object", object: 142476 }], // 3005-C
  1194: [{ how: "object", object: 142696 }], // 3005-D
  2671: [{ how: "quest start", quest: 7636, zones: [1448] }], // Petrified Bark: Vartrus the Ancient, Felwood
  2859: [{ how: "quest reward", quest: 8996, zones: [1427] }], // Brazier of Invocation: Bodley, Blackrock Mountain
  2786: [{ how: "quest reward", quest: 8228, zones: [1455] }], // Fishing Tournament!: Barrus, Ironforge, whom the DB does not spawn
};
// The seasonal events' readables, had only while the event runs, by event: the Compendium lists
// them under Holidays and Events, a line for each event. Their NPCs are spawned by the event, and
// most have no spawn in the DB.
const EVENTS = new Map([
  [2571, "winterveil"], [2841, "winterveil"], // The Feast of Winter Veil, Metzen's Letters and Notes
  [2787, "harvestfestival"], [2790, "harvestfestival"], // the poems for Uther and Grom
  [2786, "fishingextravaganza"], // Stranglethorn's flier
  // Scourge Invasion: the Call to Arms, the soldiers' letters by the Necrotic Shards, and the
  // reports the Keeper of the Rolls mails back for them.
  ...[2872, 2878, 2880, 2881, 2882, 2883, 2884, 2885, 2886, 2887, 2888, 2889, 2890].map((id) => [id, "scourgeinvasion"]),
]);
// Readables nothing in the DB places, placed by hand where the wiki has them.
const ZONES_BY_HAND = {
  124: [1434], // Green Hills of Stranglethorn: the cover of Hemet Nesingwary's book, whose pages are found in Stranglethorn Vale
  11007: [1454], // Advisor Nazgrel's Instructions: Nazgrel hands it over in Grommash Hold, by gossip
};
// Places the export has missed, by book id: a uiMapID, or -map inside a dungeon. Wowhead's Forever
// object pages list them. Applied without the world DB too, where a book otherwise keeps the place it
// had. They only add: a place Wowhead lacks is no proof the book is not there.
const SPOTS_BY_HAND = new Map([
  [1906, [-189]], // Aegwynn and the Dragon Hunt
  [1976, [-230]], // The Alliance of Lordaeron
  [2064, [-230]], // The Scourge of Lordaeron
  [2097, [-230]], // Civil War in the Plaguelands
  ["n6ccad1bb-4359-4ad5-a36b-86bbd0753696", [-189]], // Archivists of the Monastery
  ["n98d48532-3d96-44cd-8948-1459ce7f5db6", [-230]], // The Alliance Splinters
  ["n85cbbc26-0799-4063-b218-5ccf7a460567", [-230]], // Torn Scroll
  ["n65d87fb6-df46-4602-8220-fb537615e90e", [1417]], // Burnt Page
  ["na3d43708-2f6c-4b9c-a827-9fed4092ab6d", [1428]], // Altar of Reverence
  ["n578003e4-ec7f-4b22-8347-1a7246d8b393", [2548]], // Alden Amberhall
  ["n690da527-02b3-45de-bdc9-0ffee651917d", [2548]], // Brienne Stormhart
  ["naf92c80c-4b1e-4c94-bc32-1276fbbd1822", [2548]], // Fern Crimsonleaf
  ["n19f10b05-7c25-49e0-9706-46f1f573df76", [2548]], // Knights of the Brotherhood
  ["n5856f262-14a0-404b-b46a-5ad380c6e887", [2548]], // Lady Isolde Brightlance
  ["nd3e7f1fb-9145-478b-b90c-f24cae6c48d5", [2548]], // Roderick the Unbroken
  ["nc1336659-5004-452e-a5e4-2716021bdc58", [2548]], // Rosalind Ashwood
  ["n0aeef281-2c53-4975-bd58-58ab2e03e322", [2548]], // Sir Howard Armstrong
]);
// Types no title, icon or first page gives away, by book id: read off the words or the wiki.
const TYPE_BY_HAND = {
  15: "letter", // William's Shipment: "Hello Morgan, ..."
  29: "note", // Crate of Horseshoes: "A note is attached to the crate."
  58: "tablet", 62: "tablet", 285: "tablet", 324: "tablet", // the Troll Legends, from stone tablets
  358: "tablet", 359: "tablet", // The Lay and The Fall of Ameth'Aran, tablets in Darkshore's ruins
  73: "journal", // Book from Sven's Farm: Stalvan's diary
  153: "book", 161: "book", 169: "book", 177: "book", // Green Hills chapters, bound
  336: "letter", // Cloth Request: "To the Schneiders, ..."
  439: "letter", // Kravel's Scheme: "Mr. Fizzlebub, the bearer of this letter..."
  711: "letter", // Neeka's Report: "Helgrum, my compliments..."
  794: "book", // Lorgalis Manuscript: a four-page history
  1392: "letter", // Grape Manifest: "Brother Neals, ..."
  1591: "plaque", // Etched Note: a sign on Jordan Stilwell's anvil
  2271: "letter", // Cliffwatcher Longhorn Report: "Nataka, ..."
  2514: "note", // Brock's List: a list of students
  2807: "journal", // Decoded Tablet Transcription: a diary, "Day 1..."
  2838: "letter", // From the Desk of Lord Victor Nefarius: "To Whom It May Concern, ..."
  10322: "note", // Bloody Note: three pages, which would make it a book
  11007: "letter", // Advisor Nazgrel's Instructions: "Elf, As a guest of the Horde, ..."
  // The soldiers' letters from the Scourge invasion, and the reports the Keeper of the Rolls
  // mails back for them.
  2882: "letter", 2883: "letter", 2884: "letter",
  2885: "letter", 2886: "letter", 2887: "letter", 2888: "letter", 2889: "letter", 2890: "letter",
};

// ---------------------------------------------------------------- the client's tables

function table(name) {
  return wagoTable(name, { build: BUILD });
}

// ---------------------------------------------------------------- the readables

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set -- the readables corpus lives in Postgres");
const keepPlaces = process.argv.includes("--no-db");
const corpus = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let rows;
let merged;
let corpusQuests = [];
try {
  ({ rows } = await corpus.query(corpusSql(undefined, { anyLanguage: true })));
  ({ rows: merged } = await corpus.query(mergedSql()));
  // Not for --no-db, which places nothing by a quest and must run where only the books are.
  if (!keepPlaces) ({ rows: corpusQuests } = await corpus.query(corpusQuestsSql()));
} finally {
  await corpus.end();
}
// Typed by the words as Books.lua writes them, so a picture's markup is no words.
const books = booksOf(rows.map((row) => ({ ...row, pageId: luaTableId(row.pageId), bookId: luaTableId(row.bookId),
  text: spokenText(row.text ?? "") })));
const textsOf = (book) => book.rows.map((row) => row.text);

function placeByHand(places) {
  const gone = addSpots(places, SPOTS_BY_HAND, INSTANCE_ZONE, WIDE,
    (id) => typeOf({ title: books.get(id).title, world: true, texts: textsOf(books.get(id)) }));
  if (gone.length) console.log(`SPOTS_BY_HAND names books the corpus no longer has: ${gone.join(", ")}`);
}

if (keepPlaces) {
  const { places, added, left } = keptPlaces(books, await readBookInfo(), merged);
  placeByHand(places);
  await writeBookInfo(books, places);
  console.log(`${places.size} readables: ${added.length} new, their origin not known until a run with the world DB; ` +
    `${left.length} with no place left out${left.length ? `: ${left.join(", ")}` : ""}`);
  process.exit(0);
}

// A page in an item's PageID or a text object's data: only an extracted page has a number there.
const pageBook = new Map();
for (const [id, book] of books) for (const { pageId } of book.rows) if (typeof pageId === "number") pageBook.set(pageId, id);
const minted = [...books].filter(([id]) => typeof id === "string").map(([id, book]) => [id, bookOwners(book.rows)]);

// ---------------------------------------------------------------- where on the map

const uiMap = new Map((await table("UiMap")).map((r) => [Number(r.ID), r]));
const assignments = (await table("UiMapAssignment")).filter((a) => uiMap.get(Number(a.UiMapID))?.Type === "3");
const areaZone = new Map();
for (const a of assignments) if (Number(a.AreaID) > 0 && !areaZone.has(Number(a.AreaID))) areaZone.set(Number(a.AreaID), Number(a.UiMapID));
// A subzone's area is under its zone's: ParentAreaID, up to one with a zone map.
const areaParent = new Map((await table("AreaTable")).map((r) => [Number(r.ID), Number(r.ParentAreaID)]));
function zoneOfArea(area) {
  for (let a = area, hops = 0; a > 0 && hops < 4; a = areaParent.get(a) ?? 0, hops++) {
    if (areaZone.has(a)) return areaZone.get(a);
  }
  return undefined;
}

// The cities, each inside the zone around it. Ironforge and the Undercity are buildings set into
// the ground, and the map files give a point inside them the ground's area, Dun Morogh's or
// Tirisfal's; there the rectangle, which says city, is kept.
const CITY_IN = { 1453: 1429, 1454: 1411, 1455: 1426, 1456: 1412, 1457: 1438, 1458: 1420 };
const areaAt = areaReader(MAPS);

function zoneAt(map, x, y) {
  if (INSTANCE_ZONE[map]) return DUNGEONS[map] ? -map : INSTANCE_ZONE[map];
  const box = boxAt(map, x, y);
  const area = areaAt(map, x, y);
  const zone = area && zoneOfArea(area);
  if (!zone || CITY_IN[box] === zone) return box;
  return zone;
}

// The smallest zone rectangle the point is in: where the map files have no answer, and the city
// test above.
function boxAt(map, x, y) {
  let best;
  for (const a of assignments) {
    if (Number(a.MapID) !== map) continue;
    const [x0, y0, x1, y1] = [a.Region_0, a.Region_1, a.Region_3, a.Region_4].map(Number);
    if (x < Math.min(x0, x1) || x > Math.max(x0, x1) || y < Math.min(y0, y1) || y > Math.max(y0, y1)) continue;
    const size = Math.abs(x1 - x0) * Math.abs(y1 - y0);
    if (!best || size < best.size) best = { size, zone: Number(a.UiMapID) };
  }
  return best?.zone;
}

// ---------------------------------------------------------------- the quests Forever has

// With none, every quest QuestV2 lacks would pass for Cataclysm's, and its readables lose their zones.
if (!corpusQuests.length) throw new Error("quest_line has no quests -- run: make quests-sync, or make quests-import-corpus for a new database");
const FOREVER_QUESTS = foreverQuests(corpusQuests, await table("QuestV2"));
const notForever = new Set();

// ---------------------------------------------------------------- what each is (lib/book-info.mjs)

const iconPath = new Map((await table("ManifestInterfaceData")).map((r) => [Number(r.ID), (r.FilePath + r.FileName).toLowerCase()]));
const itemIcon = new Map((await table("Item")).map((r) => [Number(r.ID), iconPath.get(Number(r.IconFileDataID)) ?? ""]));

// ---------------------------------------------------------------- the world DB

const db = await mysql.createConnection({
  host: process.env.PLACES_MYSQL_HOST ?? "127.0.0.1",
  port: Number(process.env.PLACES_MYSQL_PORT ?? 3317),
  user: process.env.PLACES_MYSQL_USER ?? "root",
  password: process.env.PLACES_MYSQL_PASSWORD ?? "",
  database: process.env.PLACES_MYSQL_DATABASE ?? "world",
});
const q = async (sql, params = []) => (await db.query(sql, params))[0];
// An empty IN () is an error; -1 matches no id, where 0 would match every row left at 0.
const list = (xs) => [...new Set(xs)].length ? [...new Set(xs)] : [-1];

const sources = new Map(); // book -> Set of zones it is had in, for those carried
const bookItems = new Map(); // book -> [ item ids ]
const where = new Map();   // book -> Set of zones it stands in, for those in the world
const kind = new Map();    // book -> "world" | "carried"
let provedBy;              // book -> [ quests no one completes without having it ]
function add(book, zones) {
  if (!sources.has(book)) sources.set(book, new Set());
  for (const z of zones) if (z) sources.get(book).add(z);
}

async function names(tableName, idColumn, nameColumn, ids) {
  const out = new Map();
  if (!ids.length) return out;
  for (const r of await q(`SELECT ${idColumn} AS id, ${nameColumn} AS name FROM ${tableName} WHERE ${idColumn} IN (?)`, [list(ids)])) {
    out.set(Number(r.id), { enUS: r.name });
  }
  return out;
}
const CREATURE = "creature_template";
const OBJECT = "gameobject_template";
const QUEST = "quest_template";

async function spawnZones(spawnTable, ids) {
  const out = new Map();
  if (!ids.length) return out;
  for (const r of await q(`SELECT id, map, position_x AS x, position_y AS y FROM ${spawnTable} WHERE id IN (?)`, [list(ids)])) {
    const zone = zoneAt(Number(r.map), Number(r.x), Number(r.y));
    if (!zone) continue;
    if (!out.has(Number(r.id))) out.set(Number(r.id), new Set());
    out.get(Number(r.id)).add(zone);
  }
  return out;
}

try {
  // Standing in the world: text objects, and goobers that open a page when used, whose page is a
  // readable's.
  const stand = (book, zones) => {
    kind.set(book, "world");
    if (!where.has(book)) where.set(book, new Set());
    for (const z of zones) where.get(book).add(z);
  };
  const texts = (await q("SELECT entry, name, IF(type = 9, Data0, Data7) AS page FROM gameobject_template WHERE type = 9 OR (type = 10 AND Data7 > 0)"))
    .filter((r) => pageBook.has(Number(r.page)) && !NOT_PLACING.has(Number(r.entry)));
  const textZones = await spawnZones("gameobject", texts.map((r) => Number(r.entry)));
  for (const r of texts) {
    let zones = textZones.get(Number(r.entry));
    if (!zones && UNSPAWNED[r.name]) zones = new Set([-UNSPAWNED[r.name]]);
    if (zones) stand(pageBook.get(Number(r.page)), zones);
  }
  // A minted book read from an object stands where that object does.
  const mintedObjects = minted.flatMap(([id, owners]) => [...owners.objects].map((entry) => [entry, id]));
  const mintedZones = await spawnZones("gameobject", mintedObjects.map(([entry]) => entry));
  for (const [entry, book] of mintedObjects) if (mintedZones.has(entry)) stand(book, mintedZones.get(entry));

  // Carried: the items whose first page is a readable's.
  const itemBook = new Map();
  const carry = (item, book) => {
    itemBook.set(item, book);
    if (!bookItems.has(book)) bookItems.set(book, []);
    bookItems.get(book).push(item);
  };
  for (const r of await table("ItemSparse")) {
    const page = Number(r.PageID || 0);
    if (pageBook.has(page)) carry(Number(r.ID), pageBook.get(page));
  }
  // A minted book's pages are in no PageID: the corpus records the item a player read it from.
  for (const [id, owners] of minted) for (const item of owners.items) if (!itemBook.has(item)) carry(item, id);
  for (const book of new Set(itemBook.values())) if (!kind.has(book)) kind.set(book, "carried");
  const items = [...itemBook.keys()];

  // Loot through references: a loot table's entry -> the readable items it can give.
  async function lootEntries(lootTable, wanted) {
    const direct = new Map();
    const put = (m, e, i) => { if (!m.has(e)) m.set(e, new Set()); for (const x of i) m.get(e).add(x); };
    for (const r of await q(`SELECT Entry, Item FROM ${lootTable} WHERE ItemType = 0 AND Item IN (?)`, [list(wanted)])) put(direct, Number(r.Entry), [Number(r.Item)]);
    const refs = new Map();
    for (const r of await q("SELECT Entry, Item FROM reference_loot_template WHERE ItemType = 0 AND Item IN (?)", [list(wanted)])) put(refs, Number(r.Entry), [Number(r.Item)]);
    for (let round = 0; round < 2; round++) {
      for (const r of await q("SELECT Entry, Item FROM reference_loot_template WHERE ItemType = 1 AND Item IN (?)", [list([...refs.keys()])])) {
        put(refs, Number(r.Entry), refs.get(Number(r.Item)) ?? []);
      }
    }
    for (const r of await q(`SELECT Entry, Item FROM ${lootTable} WHERE ItemType = 1 AND Item IN (?)`, [list([...refs.keys()])])) {
      put(direct, Number(r.Entry), refs.get(Number(r.Item)) ?? []);
    }
    return direct;
  }

  // Each readable item's sources, the containers' too, so a readable in a crate takes the
  // crate's: [{ how, name, zones }] by item.
  async function sourcesOf(wanted) {
    const out = new Map();
    const put = (item, how, name, zones) => {
      if (!out.has(item)) out.set(item, []);
      out.get(item).push({ how, name, zones: [...(zones ?? [])] });
    };
    // Creatures, killed or pickpocketed.
    for (const [column, how] of [["LootID", "drop"], ["PickPocketLootID", "pickpocket"]]) {
      const loot = await lootEntries(how === "drop" ? "creature_loot_template" : "pickpocketing_loot_template", wanted);
      const creatures = new Map();
      for (const r of await q(`SELECT Entry, ${column} AS loot FROM creature_template_difficulty WHERE DifficultyID = 0 AND ${column} IN (?)`, [list([...loot.keys()])])) {
        creatures.set(Number(r.Entry), loot.get(Number(r.loot)));
      }
      const named = await names(CREATURE, "entry", "name", [...creatures.keys()]);
      const zones = await spawnZones("creature", [...creatures.keys()]);
      for (const [c, its] of creatures) {
        if (isTemplateCopy(named.get(c)?.enUS)) continue;
        for (const i of its) put(i, how, named.get(c), zones.get(c));
      }
    }
    // Chests and other objects that hold them.
    const gloot = await lootEntries("gameobject_loot_template", wanted);
    const chests = await q("SELECT entry, Data1 FROM gameobject_template WHERE type = 3 AND Data1 IN (?)", [list([...gloot.keys()])]);
    const chestZones = await spawnZones("gameobject", chests.map((r) => Number(r.entry)));
    for (const r of chests) for (const i of gloot.get(Number(r.Data1))) put(i, "object", undefined, chestZones.get(Number(r.entry)));
    // Fishing: the loot table's entry is the area fished in.
    for (const r of await q("SELECT Entry, Item FROM fishing_loot_template WHERE Item IN (?)", [list(wanted)])) {
      put(Number(r.Item), "fishing", undefined, [zoneOfArea(Number(r.Entry))].filter(Boolean));
    }
    // Quests: given at the start, rewarded, dropped for one, or mailed after; where the quest is
    // picked up, else the zone it belongs to.
    const cols = ["StartItem", "RewardItem1", "RewardItem2", "RewardItem3", "RewardItem4",
      "RewardChoiceItemID1", "RewardChoiceItemID2", "RewardChoiceItemID3", "RewardChoiceItemID4", "RewardChoiceItemID5", "RewardChoiceItemID6",
      "ItemDrop1", "ItemDrop2", "ItemDrop3", "ItemDrop4"];
    const questItems = new Map();
    const want = new Set(wanted);
    const questRows = await q(`SELECT ID, QuestSortID, ${cols.join(", ")} FROM quest_template WHERE ${cols.map((c) => `${c} IN (?)`).join(" OR ")}`, cols.map(() => list(wanted)));
    const questSort = new Map();
    for (const r of questRows) {
      questSort.set(Number(r.ID), Number(r.QuestSortID));
      for (const c of cols) {
        if (!want.has(Number(r[c]))) continue;
        const how = c === "StartItem" ? "quest start" : c.startsWith("Reward") ? "quest reward" : "quest";
        if (!questItems.has(Number(r.ID))) questItems.set(Number(r.ID), []);
        questItems.get(Number(r.ID)).push([Number(r[c]), how]);
      }
    }
    const mail = new Map();
    for (const r of await q("SELECT Entry, Item FROM mail_loot_template WHERE Item IN (?)", [list(wanted)])) mail.set(Number(r.Entry), Number(r.Item));
    for (const r of await q("SELECT ID, RewardMailTemplateID AS t FROM quest_template_addon WHERE RewardMailTemplateID IN (?)", [list([...mail.keys()])])) {
      if (!questItems.has(Number(r.ID))) questItems.set(Number(r.ID), []);
      questItems.get(Number(r.ID)).push([mail.get(Number(r.t)), "mail"]);
    }
    for (const quest of questItems.keys()) {
      if (!FOREVER_QUESTS.has(quest)) { questItems.delete(quest); notForever.add(quest); }
    }
    const quests = [...questItems.keys()];
    for (const r of await q("SELECT ID, QuestSortID FROM quest_template WHERE ID IN (?)", [list(quests)])) questSort.set(Number(r.ID), Number(r.QuestSortID));
    const givers = new Map();
    for (const [starter, spawn] of [["creature_queststarter", "creature"], ["gameobject_queststarter", "gameobject"]]) {
      const rows = await q(`SELECT id, quest FROM ${starter} WHERE quest IN (?)`, [list(quests)]);
      const zones = await spawnZones(spawn, rows.map((r) => Number(r.id)));
      for (const r of rows) {
        if (!givers.has(Number(r.quest))) givers.set(Number(r.quest), new Set());
        for (const z of zones.get(Number(r.id)) ?? []) givers.get(Number(r.quest)).add(z);
      }
    }
    for (const [quest, its] of questItems) {
      let zones = givers.get(quest);
      if (!zones?.size && questSort.get(quest) > 0) zones = [zoneOfArea(questSort.get(quest))].filter(Boolean);
      for (const [i, how] of its) put(i, how, undefined, zones);
    }
    // Sold.
    const vendors = await q("SELECT entry, item FROM npc_vendor WHERE item IN (?)", [list(wanted)]);
    const vendorNames = await names(CREATURE, "entry", "name", vendors.map((r) => Number(r.entry)));
    const vendorZones = await spawnZones("creature", vendors.map((r) => Number(r.entry)));
    for (const r of vendors) {
      if (isTemplateCopy(vendorNames.get(Number(r.entry))?.enUS)) continue;
      put(Number(r.item), "vendor", vendorNames.get(Number(r.entry)), vendorZones.get(Number(r.entry)));
    }
    return out;
  }

  const direct = await sourcesOf(items);
  // Inside another item: the container's sources.
  const contained = await q("SELECT Entry, Item FROM item_loot_template WHERE Item IN (?)", [list(items)]);
  const viaContainer = await sourcesOf(contained.map((r) => Number(r.Entry)));
  for (const [item, list_] of direct) for (const s of list_) add(itemBook.get(item), s.zones);
  for (const r of contained) {
    const book = itemBook.get(Number(r.Item));
    const zones = new Set((viaContainer.get(Number(r.Entry)) ?? []).flatMap((s) => s.zones));
    add(book, zones);
  }

  const given = ["StartItem", "RewardItem1", "RewardItem2", "RewardItem3", "RewardItem4"];
  const pairs = [];
  for (const r of await q(`SELECT ID, ${given.join(", ")} FROM quest_template WHERE ${given.map((c) => `${c} IN (?)`).join(" OR ")}`, given.map(() => list(items)))) {
    for (const c of given) pairs.push([Number(r.ID), Number(r[c])]);
  }
  // Type 1 is an item to bring; flag 4 marks an objective the quest completes without.
  for (const r of await q("SELECT QuestID, ObjectID FROM quest_objectives WHERE Type = 1 AND (Flags & 4) = 0 AND ObjectID IN (?)", [list(items)])) {
    pairs.push([Number(r.QuestID), Number(r.ObjectID)]);
  }
  // A mail's row under a full chance or in a group is one the mail may leave out.
  for (const r of await q("SELECT a.ID, m.Item FROM quest_template_addon a JOIN mail_loot_template m ON m.Entry = a.RewardMailTemplateID WHERE m.ItemType = 0 AND m.Chance >= 100 AND m.GroupId = 0 AND m.Item IN (?)", [list(items)])) {
    pairs.push([Number(r.ID), Number(r.Item)]);
  }
  provedBy = provingQuests(pairs, itemBook, FOREVER_QUESTS);

  // And what the DB cannot see. A hand source that matches one the DB found gives it its zones.
  const hand = Object.values(SOURCES_BY_HAND).flat();
  const handQuests = await names(QUEST, "ID", "LogTitle", hand.filter((s) => s.quest).map((s) => s.quest));
  const handObjects = await names(OBJECT, "entry", "name", hand.filter((s) => s.object).map((s) => s.object));
  const handObjectZones = await spawnZones("gameobject", hand.filter((s) => s.object).map((s) => s.object));
  for (const [key, list_] of Object.entries(SOURCES_BY_HAND)) {
    const book = luaTableId(key);
    for (const s of list_) {
      const name = s.quest ? handQuests.get(s.quest) : handObjects.get(s.object);
      if (!name) throw new Error(`book ${book}: no ${s.quest ? `quest ${s.quest}` : `object ${s.object}`} in the world DB`);
      add(book, s.zones ?? handObjectZones.get(s.object) ?? []);
    }
    if (!kind.has(book)) kind.set(book, "carried");
  }
} finally {
  await db.end();
}

// ---------------------------------------------------------------- the file

const bookInfo = new Map();
const counts = { world: 0, carried: 0, wide: 0, event: 0, unplaced: 0, nowhere: 0, gone: 0, quests: 0, types: {}, inDungeon: 0, dungeons: new Map() };
for (const [id, book] of [...books].sort((a, b) => compareIds(a[0], b[0]))) {
  if (cannotBeHad(book.title, textsOf(book), id)) { counts.gone++; continue; }
  const k = kind.get(id);
  let place;
  if (k) {
    const spots = new Set(k === "world" ? where.get(id) : sources.get(id));
    if (!spots.size) for (const zone of ZONES_BY_HAND[id] ?? []) spots.add(zone);
    const type = TYPE_BY_HAND[id] ?? typeOf({ title: book.title, world: k === "world", texts: textsOf(book),
      icons: (bookItems.get(id) ?? []).map((item) => itemIcon.get(item) ?? "") });
    place = placeBook({ kind: k, type, event: EVENTS.get(id), spots }, INSTANCE_ZONE, WIDE);
    counts[k]++;
  } else if (typeof id === "string") {
    place = unplacedPlace({ title: book.title, texts: textsOf(book) });
    counts.unplaced++;
  } else {
    counts.nowhere++;
    continue;
  }
  counts.types[place.type] = (counts.types[place.type] ?? 0) + 1;
  if (provedBy.has(id)) { place.quests = provedBy.get(id); counts.quests++; }
  if (place.event) counts.event++;
  if (place.wide) counts.wide++;
  const inside = [...place.dungeons ?? [], ...place.alsoDungeons ?? []];
  if (inside.length) {
    counts.inDungeon++;
    for (const d of inside) counts.dungeons.set(d, (counts.dungeons.get(d) ?? 0) + 1);
  }
  bookInfo.set(id, place);
}

placeByHand(bookInfo);
await writeBookInfo(books, bookInfo);
console.log(`${counts.world} in the world, ${counts.carried} carried (${counts.wide} across Azeroth, ${counts.event} at events), ` +
  `${counts.unplaced} read by players from nowhere known, ${counts.nowhere} with no place, ${counts.gone} that cannot be had, ` +
  `${counts.quests} found by a completed quest`);
console.log(`${counts.inDungeon} in dungeons: ` + [...counts.dungeons].sort((a, b) => a[0] - b[0])
  .map(([d, n]) => `${n} in ${DUNGEONS[d].name}`).join(", "));
console.log(Object.entries(counts.types).map(([t, n]) => `${n} ${t}`).join(", "));
console.log(`${notForever.size} quests left out as not Forever's: ${[...notForever].sort((a, b) => a - b).join(", ")}`);
