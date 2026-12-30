import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

import { booksLua, booksOf, indexLua, luaTableId, packContentLua, pageIndex, quote } from "./lua.mjs";
import { pageChecksum } from "./naming.mjs";

const entries = [
  { pageId: 10, bookId: 10, pageNumber: 1, pageCount: 2, title: "A Dusty Tome", text: "One." },
  { pageId: 11, bookId: 10, pageNumber: 2, pageCount: 2, title: "A Dusty Tome", text: "Two." },
  { pageId: 20, bookId: 20, pageNumber: 1, pageCount: 1, title: "A Note", text: "Three." },
];

test("the header says the file is generated", () => {
  assert.match(booksLua(entries), /AUTO-GENERATED[\s\S]*Do not edit by hand/);
});

test("a page is indexed by title, number and checksum", () => {
  const lua = booksLua(entries);
  assert.ok(lua.includes(`["A Dusty Tome"]`));
  assert.ok(lua.includes(`[${pageChecksum("One.")}] = 10`));
});

test("a page records which book it belongs to and where", () => {
  assert.match(booksLua(entries), /\[11\] = \{ book = 10, number = 2, text = "Two\." \}/);
});

test("captions omit page markup without changing the reader's checksum", () => {
  const text = '<HTML><BODY><H1>Ledger</H1>Three crates.$B"Paid"</BODY></HTML>';
  const lua = booksLua([{ ...entries[0], text }]);
  assert.ok(lua.includes(`text = ${quote('Ledger Three crates. "Paid"')}`));
  assert.ok(lua.includes(`[${pageChecksum(text)}] = 10`));
});

test("Lua strings preserve UTF-8 and escape quotes, backslashes and control bytes", () => {
  assert.equal(quote('Été\\"\n\t\r\u00002'), '"Été\\\\\\"\\010\\009\\013\\0002"');
});

test("a book lists its pages in reading order", () => {
  assert.match(booksLua(entries), /\[10\] = \{ title = "A Dusty Tome", pages = \{ 10, 11 \} \}/);
});

test("a unique checksum is reachable without the title", () => {
  assert.match(booksLua(entries), new RegExp(`\\[${pageChecksum("Three.")}\\] = 20`));
});

test("a checksum shared by two pages is left out of the loose index", () => {
  // Reachable by title and page number, never by checksum alone: a fallback that can
  // return the wrong page reads the wrong words aloud, which is worse than staying quiet.
  const shared = [
    { pageId: 1, bookId: 1, pageNumber: 1, pageCount: 1, title: "Ledger", text: "..." },
    { pageId: 2, bookId: 2, pageNumber: 1, pageCount: 1, title: "Tally", text: "..." },
  ];
  const lua = booksLua(shared);
  const loose = lua.slice(lua.indexOf("loose = {"), lua.indexOf("pages = {"));
  assert.ok(!loose.includes(String(pageChecksum("..."))), "the ambiguous checksum is absent");
});

test("a book nobody can have is left out with its pages", () => {
  const lua = booksLua([
    ...entries,
    { pageId: 30, bookId: 30, pageNumber: 1, pageCount: 1, title: "Deprecated Writ of Lakeshire", text: "Writ." },
    { pageId: 40, bookId: 40, pageNumber: 1, pageCount: 1, title: "Sam's Tome", text: "Missing Text" },
    { pageId: 691, bookId: 691, pageNumber: 1, pageCount: 1, title: "Musty Note", text: "Brother." },
  ]);
  assert.doesNotMatch(lua, /Deprecated|Sam's Tome|Musty Note|\[(30|40|691)\] = \{ book/);
  assert.match(lua, /\[20\] = \{ title = "A Note"/);
});

test("a quote in a title is escaped", () => {
  const lua = booksLua([
    { pageId: 1, bookId: 1, pageNumber: 1, pageCount: 1, title: 'The "Book"', text: "x" },
  ]);
  assert.ok(lua.includes('["The \\"Book\\""]'));
});

test("the output is sorted, so a re-export diffs only where the corpus moved", () => {
  const shuffled = [entries[2], entries[1], entries[0]];
  assert.equal(booksLua(shuffled), booksLua(entries));
});

test("pages that are indistinguishable on screen resolve to the lowest book, deterministically", () => {
  // "Inscribed Kodo Leather" is four different books holding identical text. Nothing on
  // screen tells them apart -- same title, same page number, same words -- so the addon
  // cannot either, and the narration is the same whichever it picks. What matters is that
  // it picks the same one every time rather than whichever row was written last.
  const identical = [
    { pageId: 40, bookId: 40, pageNumber: 1, pageCount: 1, title: "Inscribed Kodo Leather", text: "Same." },
    { pageId: 30, bookId: 30, pageNumber: 1, pageCount: 1, title: "Inscribed Kodo Leather", text: "Same." },
  ];
  const lua = booksLua(identical);
  assert.match(lua, new RegExp(`\\[1\\] = \\{ \\[${pageChecksum("Same.")}\\] = 30 \\}`));
});

test("a page is found under each of its texts", () => {
  const { index } = pageIndex([
    { pageId: 38, bookId: 38, pageNumber: 1, titles: ["Nota de Wiley"], texts: ["Stoutmantle --", "Mantorrecio:"] },
  ]);
  const byChecksum = index.get("Nota de Wiley").get(1);
  assert.equal(byChecksum.get(pageChecksum("Stoutmantle --")), 38);
  assert.equal(byChecksum.get(pageChecksum("Mantorrecio:")), 38);
});

test("a minted page is written as a quoted key", () => {
  const lines = indexLua(pageIndex([{ pageId: "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11", bookId: "n1", pageNumber: 1, title: "X", text: "Y" }]), "extra");
  assert.ok(lines.some((line) => line.includes('= "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11"')));
  assert.equal(lines[0], "\textraIndex = {");
});

test("a minted book and its pages are fully written by the export", () => {
  const pageId = "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11";
  const bookId = "nc0bf109d-e5d1-494d-ba1b-12a6b27352a8";
  const lua = booksLua([{ pageId, bookId, pageNumber: 1, pageCount: 1, title: "Mechanic's Log",
    bookTitle: "Gozwin's Mechanic's Log", text: "Y" }]);
  assert.match(lua, new RegExp(`\\[${pageChecksum("Y")}\\] = "${pageId}"`));
  assert.match(lua, new RegExp(`\\["${pageId}"\\] = \\{ book = "${bookId}"`));
  assert.match(lua, new RegExp(`\\["Mechanic's Log"\\]`));
  assert.match(lua, new RegExp(`\\["${bookId}"\\] = \\{ title = "Gozwin's Mechanic's Log", pages = \\{ "${pageId}" \\} \\}`));
});

test("database ids keep numeric keys numeric and minted keys quoted", () => {
  assert.equal(luaTableId("2859"), 2859);
  assert.equal(luaTableId("nc0bf109d-e5d1-494d-ba1b-12a6b27352a8"), "nc0bf109d-e5d1-494d-ba1b-12a6b27352a8");
});

test("an item or object names the book it opens", () => {
  const lua = booksLua([
    { ...entries[0], ownerKind: "item", ownerIds: [2794] },
    { ...entries[1], ownerKind: "item", ownerIds: [2794] },
    { ...entries[2], ownerKind: "object", ownerIds: [175732, 175733] },
  ]);
  assert.match(lua, /item = \{\n\t\t\t\[2794\] = 10,\n\t\t\}/);
  assert.match(lua, /object = \{\n\t\t\t\[175732\] = 20,\n\t\t\t\[175733\] = 20,\n\t\t\}/);
});

test("the Plain Letter a letter becomes out of the mailbox names no book", () => {
  const lua = booksLua([
    { ...entries[0], ownerKind: "item", ownerIds: [8383, 2794] },
  ]);
  assert.match(lua, /item = \{\n\t\t\t\[2794\] = 10,\n\t\t\}/);
});

test("an id that opens two books names neither", () => {
  const lua = booksLua([
    { ...entries[0], ownerKind: "object", ownerIds: [1] },
    { ...entries[2], ownerKind: "object", ownerIds: [1, 2] },
  ]);
  assert.match(lua, /object = \{\n\t\t\t\[2\] = 20,\n\t\t\}/);
});

const GRETCHEN = [
  { pageId: "npage1", bookId: "nbook", pageNumber: 1, title: "Informe", bookTitle: "Informe del montaraz Gretchen",
    text: "Informe sobre los wendigos.", ownerKind: "item", ownerIds: [990001] },
  { pageId: "npage2", bookId: "nbook", pageNumber: 2, title: "Informe", bookTitle: "Informe del montaraz Gretchen",
    text: "Más recursos.", ownerKind: "item", ownerIds: [990001] },
];

test("a pack's content holds its books as Books.lua writes them, under the pack's language", () => {
  const lua = packContentLua("esMX", GRETCHEN, new Map()).join("\n");
  assert.match(lua, /^SpokenPackContent = SpokenPackContent or \{\}\ntable\.insert\(SpokenPackContent, \{/);
  assert.match(lua, /addon = ADDON_NAME, language = "esMX", section = "readables",/);
  assert.match(lua, /\t\t\t\["nbook"\] = \{ title = "Informe del montaraz Gretchen", pages = \{ "npage1", "npage2" \} \},/);
  assert.match(lua, /\t\t\t\["npage2"\] = \{ book = "nbook", number = 2, text = "Más recursos\." \},/);
  assert.match(lua, /\t\t\titem = \{\n\t\t\t\t\[990001\] = "nbook",/);
  // The same lines as the addon's own file, deeper in.
  const books = booksLua(GRETCHEN);
  assert.ok(books.includes('\t\t["nbook"] = { title = "Informe del montaraz Gretchen", pages = { "npage1", "npage2" } },'));
});

test("a pack's book is placed as book-info.mjs placed it, else where its origin is not known", () => {
  const placed = packContentLua("esMX", GRETCHEN, new Map([["nbook", { kind: "carried", type: "letter", zones: [1426] }]])).join("\n");
  assert.match(placed, /\t\tplaces = \{\n\t\t\t\["nbook"\] = \{ kind = "carried", type = "letter", zones = \{ 1426 \} \},/);
  const unplaced = packContentLua("esMX", GRETCHEN, new Map()).join("\n");
  assert.match(unplaced, /\t\tplaces = \{\n\t\t\t\["nbook"\] = \{ type = "other" \},/);
  const picture = [{ ...GRETCHEN[0], text: '<HTML><BODY><IMG src="map"/></BODY></HTML>' }];
  assert.match(packContentLua("esMX", picture, new Map()).join("\n"), /\["nbook"\] = \{ type = "picture" \},/);
});

test("a pack's content leaves out a book nobody can have, and is nothing without one", () => {
  assert.deepEqual(packContentLua("deDE", [{ ...GRETCHEN[0], bookTitle: "TEST Brief", title: "TEST Brief" }], new Map()), []);
});

test("a book Classic never gave is in another game's content", () => {
  const book = [{ pageId: 691, bookId: 691, pageNumber: 1, title: "A Note", text: "Words." }];
  assert.deepEqual(packContentLua("enUS", book, new Map()), []);
  assert.match(packContentLua("enUS", book, new Map(), "retail").join("\n"), /\[691\] = \{ title = "A Note"/);
});

test("a pack's content parses as Lua", { skip: spawnSync("luajit", ["-v"]).error ? "no luajit" : false }, () => {
  const lua = ["local ADDON_NAME = 'SpokenReadablesAudio_esMX'", ...packContentLua("esMX", GRETCHEN, new Map()),
    "assert(SpokenPackContent[1].data.books.nbook.pages[2] == 'npage2')",
    "assert(SpokenPackContent[1].data.places.nbook.type == 'other')"].join("\n");
  const run = spawnSync("luajit", ["-"], { input: lua });
  assert.equal(run.status, 0, String(run.stderr));
});

test("a book has one title wherever it is grouped: the owner's name for a minted one", () => {
  const books = booksOf([
    { pageId: "np1", bookId: "nb", title: "Informe", bookTitle: "Informe del montaraz Gretchen" },
    { pageId: "np2", bookId: "nb", title: "Informe", bookTitle: "Informe del montaraz Gretchen" },
    { pageId: 15, bookId: 15, title: "A Note", bookTitle: null },
  ]);
  assert.equal(books.get("nb").title, "Informe del montaraz Gretchen");
  assert.deepEqual(books.get("nb").rows.map((row) => row.pageId), ["np1", "np2"]);
  assert.equal(books.get(15).title, "A Note");
});

test("the export says which page and book each merged id became, where it has the page", () => {
  const row = (from, to, bookId, toBookId) => ({ from, to, bookId, toBookId });
  const lua = booksLua(entries, [
    row("n2", "11", "nb2", "10"),
    row("n1", "11", null, "10"),
    row("n3", "99", "nb3", "99"),
  ]);
  assert.ok(lua.includes('\tmerged = {\n\t\tpages = {\n\t\t\t["n1"] = 11,\n\t\t\t["n2"] = 11,\n\t\t},\n\t\tbooks = {\n\t\t\t["nb2"] = 10,\n\t\t},\n\t},'));
});
