// The rules book-info.mjs applies to what it reads, kept apart from the database so they can be
// tested.

import { luaTableId } from "../../../lib/lua-text.mjs";
import { namesOneBook } from "./owners.mjs";

// A creature template that copies another for a difficulty or a test, as Alterac Valley's
// "Alliance Sentinel (1)" and "Commander Dardosh <old> (1)" do. Named as a source, it showed on a
// page as "Dropped by Alliance Sentinel (1)".
export function isTemplateCopy(name) {
  return / \(\d+\)$/.test(name ?? "") || /<old>/i.test(name ?? "");
}

// Readables with words that no one can have: the Forsaken class letters that were never given out
// (the Musty Note, Parchment, Scroll, Letter and Missive). No loot, quest, vendor or mail names
// their items.
export const NEVER_HAD = new Set([691, 692, 693, 694, 695]);

// A readable nobody can have, which would keep every "found X of Y" out of reach: one of
// NEVER_HAD (by book id), a test item, one the game retired, or one whose every page is the
// server's "Missing Text", left where a beta item's words were never written. Books.lua, BookInfo.lua
// and the sound pack all leave these out.
export function cannotBeHad(title, texts = [], bookId = null) {
  if (NEVER_HAD.has(bookId)) return true;
  if (/^(Deprecated|TEST |Test )/.test(title) || /\(old\)$/.test(title)) return true;
  return texts.length > 0 && texts.every((text) => text.trim() === "Missing Text");
}

// A title that names its own form says what it is better than its item's icon does: the game
// gave "Maybell's Love Letter" a scroll's icon and "Crystallized Note" a tablet's.
const FORM_TYPE = [
  [/journal|diary|\blog\b/i, "journal"], [/letter|missive|envelope/i, "letter"],
  [/\bnote\b|parchment/i, "note"], [/scroll/i, "scroll"], [/tablet/i, "tablet"],
];
// Then the icon, then the rest of the title.
const ICON_TYPE = [
  [/inv_misc_book/, "book"], [/inv_letter/, "letter"], [/inv_misc_note|leatherscrap|bandage/, "note"],
  [/inv_scroll/, "scroll"], [/stonetablet|inv_misc_rune/, "tablet"],
];
const TITLE_TYPE = [
  [/page/i, "note"], [/book|tome|manual|codex|libram|guide/i, "book"],
  [/orders|report|deed|writ|plans/i, "scroll"],
];

// What a readable is, from its title, its pages' words (`texts`, first page first) and its items'
// icons. One with no words on any page is a picture or a map: the game draws it, as the Snapshot of
// Gammerita and the Crude Map. One standing in the world by its name, its first page and how many
// pages it has (a gravestone, a museum's exhibit, a book on a shelf, else a plaque or a sign); a
// carried one by the form its title names, else its item's icon, else the rest of its title.
//
// A grave is known by its words too: Uther's, Durotan's and Grom's markers carry their names, not
// "Tombstone", and open "Here lies". "In memory of" is left out: Horatio Montgomery's plaque in
// Stormwind is a memorial, not a grave.
export function typeOf({ title, world = false, texts = [], icons = [] }) {
  if (texts.length && texts.every((text) => text.trim() === "")) return "picture";
  if (world) {
    if (/tombstone|headstone|here lies|in loving memory|\bgrave/i.test(title)) return "grave";
    if (/^\s*(here lies|in loving memory)/i.test(texts[0] ?? "")) return "grave";
    if (/skeleton|\begg\b|talon|skull of|astrolabe|catapult|armor of|relics|reliefs|strider/i.test(title)) return "exhibit";
    if (/journal|diary/i.test(title)) return "journal";
    if (texts.length > 1) return "book";
    if (/\bnote\b/i.test(title)) return "note";
    return "plaque";
  }
  for (const [pattern, type] of FORM_TYPE) if (pattern.test(title)) return type;
  for (const icon of icons) {
    for (const [pattern, type] of ICON_TYPE) if (pattern.test(icon)) return type;
  }
  for (const [pattern, type] of TITLE_TYPE) if (pattern.test(title)) return type;
  return "other";
}

// The dungeons and raids a readable is had in, by map: `spots` are where it is had, a uiMapID for a
// zone and -map for a spawn inside a dungeon, and `entrance` gives each dungeon's map the zone its
// entrance is in. `dungeons` are those it is had in from inside alone; `alsoDungeons` those whose
// zone has it outside too, as Tirisfal has the Scarlet Monastery's Aegwynn and the Dragon Hunt. Two
// lists, because an addon that reads only `dungeons` takes the readable out of the zone for them.
export function dungeonsOf(spots, entrance) {
  const inZone = new Map();
  for (const spot of spots) {
    const zone = spot < 0 ? entrance[-spot] : spot;
    if (!inZone.has(zone)) inZone.set(zone, new Set());
    inZone.get(zone).add(spot < 0 ? -spot : 0);
  }
  const [dungeons, alsoDungeons] = [[], []];
  for (const maps of inZone.values()) (maps.delete(0) ? alsoDungeons : dungeons).push(...maps);
  const byMap = (a, b) => a - b;
  return { dungeons: dungeons.sort(byMap), alsoDungeons: alsoDungeons.sort(byMap) };
}

// The quests that prove a character had a readable, by book. `pairs` are [quest, item]. The addon
// finds the readable for whoever completed one, so an item the quest may not give must not be in them.
export function provingQuests(pairs, itemBook, quests) {
  const out = new Map();
  for (const [quest, item] of pairs) {
    const book = itemBook.get(item);
    if (book === undefined || !quests.has(quest)) continue;
    if (!out.has(book)) out.set(book, new Set());
    out.get(book).add(quest);
  }
  return new Map([...out].map(([book, ids]) => [book, [...ids].sort((a, b) => a - b)]));
}

// The quests with a spoken English line. The rule must stay the quests corpus's own
// (_speaker_rows in pipelines/quests/tts_cli/corpus_db.py), or a readable is placed by a quest it lacks.
export function corpusQuestsSql() {
  return `select distinct l."questId" from "quest_line" l
           where l."lang" = 'enUS' and l."isCurrent" and l."questId" is not null
             and exists (select 1 from "quest_line_speaker" s
                          where s."lineId" = l."lineId" and s."variant" = l."variant")`;
}

// The quests Forever has: one the corpus voices or the client's QuestV2 lists. The repack's
// quest_template also carries Cataclysm's rows (24900-29021), whose items gave readables zones
// Forever never hands them out in. QuestV2 alone will not do: it lacks hundreds of quests the corpus
// shows live, Stormwind Library (579) and the Fishing Flier's (8228, 8229) among them.
export function foreverQuests(corpusQuests, questV2) {
  return new Set([...corpusQuests.map((row) => Number(row.questId)), ...questV2.map((row) => Number(row.ID))].filter(Boolean));
}

// A book's owners, its way into the world database where its pages are in no item's PageID, as a
// minted book's are: its items and objects, the letter copy left out, as Books.lua's owners leave it.
export function bookOwners(rows) {
  const owners = { items: new Set(), objects: new Set() };
  for (const row of rows) {
    const into = row.ownerKind === "object" ? owners.objects : row.ownerKind === "item" ? owners.items : null;
    for (const id of row.ownerIds ?? []) if (into && namesOneBook(row.ownerKind, id)) into.add(id);
  }
  return owners;
}

// A readable's place, in BookInfo.lua's shape, from where it stands or is had: `spots` are uiMapIDs,
// and -map for a spawn inside a dungeon, which `entrance` gives the zone of. Had in more than
// `wide` zones, it is "found across Azeroth" rather than listed under each.
export function placeBook({ kind, type, event, spots }, entrance, wide) {
  const zones = new Set([...spots].map((spot) => (spot < 0 ? entrance[-spot] : spot)));
  const place = { kind, type };
  if (event) place.event = event;
  if (zones.size > wide) {
    place.wide = true;
  } else if (zones.size) {
    place.zones = [...zones].sort((a, b) => a - b);
    const { dungeons, alsoDungeons } = dungeonsOf(spots, entrance);
    if (dungeons.length) place.dungeons = dungeons;
    if (alsoDungeons.length) place.alsoDungeons = alsoDungeons;
  }
  return place;
}

// More spots for the books `added` names, beside those each already has; the ids `places` lacks come
// back. A book with no place yet stands in the world there, and `worldType` types it where its title
// did not. An event's or a wide one is listed under neither zones nor dungeons, so it stays as it is.
export function addSpots(places, added, entrance, wide, worldType) {
  const gone = [];
  for (const [id, more] of added) {
    const place = places.get(id);
    if (!place) { gone.push(id); continue; }
    if (place.event || place.wide) continue;
    const inside = new Set((place.dungeons ?? []).map((map) => entrance[map]));
    const spots = new Set([
      ...(place.zones ?? []).filter((zone) => !inside.has(zone)),
      ...[...place.dungeons ?? [], ...place.alsoDungeons ?? []].map((map) => -map),
      ...more,
    ]);
    const type = place.kind || place.type !== "other" ? place.type : worldType(id);
    const placed = placeBook({ kind: place.kind ?? "world", type, spots }, entrance, wide);
    places.set(id, place.quests ? { ...placed, quests: place.quests } : placed);
  }
  return gone;
}

// A readable a player has read whose origin nothing in the world database gives, as most minted
// ones are: it is had somewhere, so the Compendium lists it where the origin is not known rather
// than leaving it out as it leaves out one nobody can have.
export function unplacedPlace({ title, texts }) {
  return { type: typeOf({ title, texts }) };
}

// Every book's place without the world DB: the one `known` has, else, for a minted book, under the
// origin not known. An extracted book with none stays out: the run with the DB found no way to have it.
// A merged book's quests go to the book it is part of now: they prove that one as well.
export function keptPlaces(books, known, merged = []) {
  const [places, added, left] = [new Map(), [], []];
  for (const [id, book] of books) {
    const texts = book.rows.map((row) => row.text);
    if (cannotBeHad(book.title, texts, id)) continue;
    if (known.has(id)) {
      places.set(id, known.get(id));
    } else if (typeof id === "string") {
      places.set(id, unplacedPlace({ title: book.title, texts }));
      added.push(id);
    } else {
      left.push(id);
    }
  }
  for (const { bookId, toBookId } of merged) {
    const quests = bookId === null ? undefined : known.get(luaTableId(bookId))?.quests;
    const id = luaTableId(toBookId);
    const place = places.get(id);
    if (quests && place) places.set(id, { ...place, quests: [...new Set([...place.quests ?? [], ...quests])].sort((a, b) => a - b) });
  }
  return { places, added, left };
}

export function infoLua(place) {
  const parts = [];
  if (place.kind) parts.push(`kind = "${place.kind}"`);
  parts.push(`type = "${place.type}"`);
  if (place.event) parts.push(`event = "${place.event}"`);
  if (place.wide) parts.push("wide = true");
  if (place.zones) parts.push(`zones = { ${place.zones.join(", ")} }`);
  if (place.dungeons) parts.push(`dungeons = { ${place.dungeons.join(", ")} }`);
  if (place.alsoDungeons) parts.push(`alsoDungeons = { ${place.alsoDungeons.join(", ")} }`);
  if (place.quests) parts.push(`quests = { ${place.quests.join(", ")} }`);
  return `{ ${parts.join(", ")} }`;
}
