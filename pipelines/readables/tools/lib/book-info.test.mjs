import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { test } from "node:test";

import pg from "pg";

import { seedDatabase } from "../../../lib/test-db.mjs";
import {
  addSpots, bookOwners, cannotBeHad, corpusQuestsSql, dungeonsOf, foreverQuests, isTemplateCopy, keptPlaces, placeBook, infoLua, provingQuests,
  typeOf, unplacedPlace,
} from "./book-info.mjs";

test("a difficulty or test copy of a creature is not a source", () => {
  assert.equal(isTemplateCopy("Alliance Sentinel (1)"), true);
  assert.equal(isTemplateCopy("Frostwolf Bowman (3)"), true);
  assert.equal(isTemplateCopy("Commander Dardosh <old> (1)"), true);
  assert.equal(isTemplateCopy("Lieutenant Murp <old>"), true);
});

test("a creature's own template is a source", () => {
  assert.equal(isTemplateCopy("Alliance Sentinel"), false);
  assert.equal(isTemplateCopy("Defias Messenger"), false);
  assert.equal(isTemplateCopy(undefined), false);
});

const SCROLL = "interface/icons/inv_scroll_03.blp";
const TABLET = "interface/icons/inv_misc_stonetablet_05.blp";
const NOTE = "interface/icons/inv_misc_note_01.blp";
const BOOK = "interface/icons/inv_misc_book_09.blp";

test("a carried readable whose title names its form is that form, whatever its icon", () => {
  assert.equal(typeOf({ title: "Maybell's Love Letter", icons: [SCROLL] }), "letter");
  assert.equal(typeOf({ title: "Crystallized Note", icons: [TABLET] }), "note");
  assert.equal(typeOf({ title: "Kodo Skin Scroll", icons: [NOTE] }), "scroll");
  assert.equal(typeOf({ title: "Weatherworn Parchment", icons: [SCROLL] }), "note");
});

test("a plural is not a form: Jordan's Weapon Notes is a letter by its icon", () => {
  assert.equal(typeOf({ title: "Jordan's Weapon Notes", icons: ["interface/icons/inv_letter_02.blp"] }), "letter");
});

test("a carried readable whose title names no form goes by its icon, then its title", () => {
  assert.equal(typeOf({ title: "Lorgalis Manuscript", icons: [NOTE] }), "note");
  assert.equal(typeOf({ title: "The Story of Morgan Ladimore", icons: [BOOK] }), "book");
  assert.equal(typeOf({ title: "Green Hills of Stranglethorn - Page 1", icons: [] }), "note");
  assert.equal(typeOf({ title: "William's Shipment", icons: [] }), "other");
});

test("a readable in the world goes by its name and its pages", () => {
  assert.equal(typeOf({ title: "Eliza's Tombstone", world: true }), "grave");
  assert.equal(typeOf({ title: "Pteradon Skeleton", world: true }), "exhibit");
  assert.equal(typeOf({ title: "Aftermath of the Second War", world: true, texts: ["The Second War", "", "", "", "", "Turalyon"] }), "book");
  assert.equal(typeOf({ title: "Kurdran Wildhammer", world: true }), "plaque");
});

test("a marker that opens \"Here lies\" is a grave, whatever its name", () => {
  assert.equal(typeOf({ title: "Uther the Lightbringer", world: true, texts: ["Here lies Uther the Lightbringer"] }), "grave");
  assert.equal(typeOf({ title: "Rock of Durotan", world: true, texts: ["Here lies Durotan - first Chieftain"] }), "grave");
  assert.equal(typeOf({ title: "A Grave", world: true, texts: ["In loving memory of Jesse Morales"] }), "grave");
});

test("a memorial is a plaque, not a grave", () => {
  assert.equal(typeOf({ title: "Horatio Montgomery, M.D.", world: true, texts: ["In memory of my dear mentor"] }), "plaque");
});

test("the Hall of Explorers' Geru Strider is an exhibit", () => {
  assert.equal(typeOf({ title: "Geru Strider", world: true }), "exhibit");
});

test("journals and diaries are one type, carried or on a shelf", () => {
  assert.equal(typeOf({ title: "A Faded Journal Page", icons: [NOTE] }), "journal");
  assert.equal(typeOf({ title: "Damp Diary Page (Day 4)", icons: [NOTE] }), "journal");
  assert.equal(typeOf({ title: "Diary of Weavil", icons: [BOOK] }), "journal");
  assert.equal(typeOf({ title: "Gozwin's Mechanic's Log", icons: [BOOK] }), "journal");
  assert.equal(typeOf({ title: "Baelog's Journal", world: true, texts: ["I've sent Eric and Olaf"] }), "journal");
});

test("a readable with no words on any page is a picture", () => {
  assert.equal(typeOf({ title: "Snapshot of Gammerita", texts: [""] }), "picture");
  assert.equal(typeOf({ title: "Of Love and Family", icons: [SCROLL], texts: [""] }), "picture");
  assert.equal(typeOf({ title: "Book from Sven's Farm", icons: [BOOK], texts: ["Sven's journal", ""] }), "book");
});

test("a readable whose every page is Missing Text cannot be had", () => {
  assert.equal(cannotBeHad("Sam's Tome", ["Missing Text"]), true);
  assert.equal(cannotBeHad("Inscribed Kodo Leather", ["Missing Text", "Missing Text"]), true);
  assert.equal(cannotBeHad("Book from Sven's Farm", ["Missing Text", "Stalvan's words"]), false);
});

test("test and retired items cannot be had, by their titles", () => {
  assert.equal(cannotBeHad("Deprecated Tome of the Cabal", ["Some words"]), true);
  assert.equal(cannotBeHad("TEST Language Item", ["Some words"]), true);
  assert.equal(cannotBeHad("Old Letter (old)", ["Some words"]), true);
  assert.equal(cannotBeHad("Letter to Ello", ["Some words"]), false);
});

test("the Forsaken class letters never given out cannot be had, by their ids", () => {
  assert.equal(cannotBeHad("Musty Note", ["Some words"], 691), true);
  assert.equal(cannotBeHad("Musty Note", ["Some words"], 22), false);
});

test("a readable had only inside a dungeon names it, one per zone", () => {
  const entrance = { 230: 1427, 229: 1427, 289: 1422, 70: 1418 };
  assert.deepEqual(dungeonsOf(new Set([-230]), entrance), { dungeons: [230], alsoDungeons: [] });
  assert.deepEqual(dungeonsOf(new Set([1455, -289, -230, 1457]), entrance), { dungeons: [230, 289], alsoDungeons: [] });
  assert.deepEqual(dungeonsOf(new Set([-230, -229]), entrance), { dungeons: [229, 230], alsoDungeons: [] });
});

test("a readable had in a dungeon and outside it in the same zone is in both", () => {
  const entrance = { 70: 1418, 289: 1422 };
  assert.deepEqual(dungeonsOf(new Set([-70, 1418]), entrance), { dungeons: [], alsoDungeons: [70] });
  assert.deepEqual(dungeonsOf(new Set([1418, -70, -289]), entrance), { dungeons: [289], alsoDungeons: [70] });
  assert.deepEqual(dungeonsOf(new Set([1453, 1429]), entrance), { dungeons: [], alsoDungeons: [] });
});

test("a quest is Forever's when the corpus voices it or the client's QuestV2 lists it", () => {
  const quests = foreverQuests([{ questId: 579 }, { questId: null }, {}], [{ ID: "417" }, { ID: "1124" }]);
  assert.deepEqual([...quests].sort((a, b) => a - b), [417, 579, 1124]);
  assert.equal(quests.has(26855), false);
});

// Needs DATABASE_URL naming a migrated test database; skipped without one.
test("the corpus's quests are the database's with a current, spoken English line", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { sql, lit } = seed;
    const first = 900_000_000 + randomInt(1e7) * 10;
    const quest = { spoken: first, german: first + 1, retired: first + 2, silent: first + 3 };
    const ids = Object.values(quest).map((id) => lit(`q:${id}:accept`)).join(", ");
    seed.onCleanup(`delete from "quest_line" where "lineId" in (${ids})`);
    seed.onCleanup(`delete from "quest_line_speaker" where "lineId" in (${ids})`);
    const line = (id, { lang = "enUS", current = true, speaker = true } = {}) => {
      const lineId = lit(`q:${id}:accept`);
      sql(`insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
             "questTitle", "fileName", "text", "originalText", "generatable")
           values (${lineId}, 0, ${lit(lang)}, 1, ${current}, 'extracted', 'accept', ${id}, 'Xq', ${lineId}, 'Xq.', 'Xq.', true)`);
      if (speaker) sql(`insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName",
             "race", "gender", "flavor", "voice")
           values (${lineId}, 0, ${lit(lang)}, ${id}, 'creature', 1, 'Xq', 'human', 'male', 'warrior', 'human-male-warrior')`);
    };
    line(quest.spoken);
    line(quest.german, { lang: "deDE" });
    line(quest.retired, { current: false });
    line(quest.silent, { speaker: false });
    const { rows } = await pool.query(corpusQuestsSql());
    const ours = Object.values(quest);
    assert.deepEqual(rows.map((row) => Number(row.questId)).filter((id) => ours.includes(id)), [quest.spoken]);
  } finally {
    await pool.end();
    seed.cleanup();
  }
});

const ROWS = [
  { pageId: "nminted", bookId: "nbook", ownerKind: "object", ownerIds: [990001] },
  { pageId: "nminted2", bookId: "nbook", ownerKind: "object", ownerIds: [990001] },
  { pageId: "nletter", bookId: "nletter", ownerKind: "item", ownerIds: [8383, 990002] },
];

test("a book's owners are its way into the world database, the letter copy left out", () => {
  assert.deepEqual([...bookOwners(ROWS.slice(0, 2)).objects], [990001]);
  assert.deepEqual([...bookOwners(ROWS.slice(0, 2)).items], []);
  assert.deepEqual([...bookOwners(ROWS.slice(2)).items], [990002]);
});

test("a place lists its zones, a dungeon's spawn under the zone of its entrance", () => {
  const place = placeBook({ kind: "world", type: "plaque", spots: new Set([-389, 1440]) }, { 389: 1454 }, 8);
  assert.deepEqual(place, { kind: "world", type: "plaque", zones: [1440, 1454], dungeons: [389] });
  assert.equal(infoLua(place), '{ kind = "world", type = "plaque", zones = { 1440, 1454 }, dungeons = { 389 } }');
});

test("a readable had in a dungeon and in the zone around it names both", () => {
  const entrance = { 189: 1420, 289: 1422 };
  const place = placeBook({ kind: "world", type: "book", spots: new Set([1420, -189, 1436, -289]) }, entrance, 8);
  assert.deepEqual(place, { kind: "world", type: "book", zones: [1420, 1422, 1436], dungeons: [289], alsoDungeons: [189] });
  assert.equal(infoLua(place),
    '{ kind = "world", type = "book", zones = { 1420, 1422, 1436 }, dungeons = { 289 }, alsoDungeons = { 189 } }');
});

test("a place had in too many zones is wide, and an event's names it", () => {
  const spots = new Set([1, 2, 3, 4]);
  const place = placeBook({ kind: "carried", type: "letter", event: "winterveil", spots }, {}, 3);
  assert.equal(infoLua(place), '{ kind = "carried", type = "letter", event = "winterveil", wide = true }');
});

test("a place names the quests that prove it was had", () => {
  assert.equal(infoLua({ kind: "carried", type: "letter", zones: [1429], quests: [4, 30] }),
    '{ kind = "carried", type = "letter", zones = { 1429 }, quests = { 4, 30 } }');
});

test("a readable read from nowhere known is typed and has no kind", () => {
  assert.equal(infoLua(unplacedPlace({ title: "Mountaineer Gretchen's Report", texts: ["Words."] })), '{ type = "scroll" }');
});

test("without the world DB a book keeps its place, a new minted one has no origin, and an extracted one with none stays out", () => {
  const book = (title) => ({ title, rows: [{ text: "Words." }] });
  const books = new Map([[15, book("A Letter")], [16, book("A Page")], ["nold", book("Old Note")], ["nnew", book("Ranger's Report")],
    [17, book("Deprecated Letter")]]);
  const placed = { kind: "carried", type: "letter", zones: [1429] };
  const known = new Map([[15, placed], ["nold", { kind: "world", type: "note", zones: [1436] }], [17, placed], ["ngone", placed]]);
  const { places, added, left } = keptPlaces(books, known);
  assert.deepEqual([...places], [[15, placed], ["nold", known.get("nold")], ["nnew", { type: "scroll" }]]);
  assert.deepEqual([added, left], [["nnew"], [16]]);
});

test("a book is proved by every Forever quest that gives or takes one of its items, once each", () => {
  const itemBook = new Map([[745, 209], [746, 209], [277976, "nc0bf109d"]]);
  const pairs = [[30, 745], [4, 746], [30, 746], [97277, 277976], [25000, 745], [4, 999]];
  assert.deepEqual([...provingQuests(pairs, itemBook, new Set([4, 30, 97277]))],
    [[209, [4, 30]], ["nc0bf109d", [97277]]]);
});

test("a merged book's quests go to the book it is part of now", () => {
  const book = { title: "Scroll", rows: [{ text: "Words." }] };
  const known = new Map([["nkept", { type: "scroll", quests: [9] }], ["nold", { type: "other", quests: [4, 9] }], ["nhalf", { type: "other", quests: [1] }]]);
  const merged = [{ bookId: "nold", toBookId: "nkept" }, { bookId: null, toBookId: "nkept" }];
  const { places } = keptPlaces(new Map([["nkept", book]]), known, merged);
  assert.deepEqual([...places], [["nkept", { type: "scroll", quests: [4, 9] }]]);
  assert.deepEqual(known.get("nkept").quests, [9]);
});

test("a place added by hand joins those a book has, and adding it again changes nothing", () => {
  const entrance = { 189: 1420, 230: 1427, 329: 1423 };
  const add = (place, spots) => {
    const places = new Map([["book", place]]);
    for (let run = 0; run < 2; run++) addSpots(places, new Map([["book", spots]]), entrance, 8, () => "plaque");
    return places.get("book");
  };
  assert.deepEqual(add({ kind: "world", type: "book", zones: [1420, 1453] }, [-189]),
    { kind: "world", type: "book", zones: [1420, 1453], alsoDungeons: [189] });
  assert.deepEqual(add({ kind: "carried", type: "book", zones: [1420, 1423], dungeons: [189], alsoDungeons: [329], quests: [4] }, [-230]),
    { kind: "carried", type: "book", zones: [1420, 1423, 1427], dungeons: [189, 230], alsoDungeons: [329], quests: [4] });
  assert.deepEqual(add({ type: "other" }, [1417]), { kind: "world", type: "plaque", zones: [1417] });
  assert.deepEqual(add({ type: "scroll" }, [-230]), { kind: "world", type: "scroll", zones: [1427], dungeons: [230] });
  assert.deepEqual(add({ kind: "carried", type: "letter", wide: true }, [1417]), { kind: "carried", type: "letter", wide: true });
});

test("a place added by hand for a book the corpus lost is reported", () => {
  assert.deepEqual(addSpots(new Map(), new Map([["ngone", [1417]]]), {}, 8, () => "plaque"), ["ngone"]);
});
