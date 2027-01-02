import { randomInt } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { seedDatabase } from "../../../lib/test-db.mjs";
import { buildLookup, contentRows, localeEntries, lookupPath, packLua } from "./lookup.mjs";
import { bookIdsIn, booksLua } from "./lua.mjs";
import { pageChecksum } from "./naming.mjs";

test("English's lookup stays in the pack folder", () => {
  assert.match(lookupPath("enUS"), /addons\/SpokenReadablesAudio\/Data\/Sounds\.lua$/);
});

test("a voiced page carries caption text from its current language row", () => {
  const lua = packLua("esMX", [{ pageId: 15, file: "15", durationSec: 2.5,
    text: "<H1>Registro</H1>Hola.$BAdiós." }]);
  assert.match(lua, /text = "Registro\\010Hola\. Adiós\."/);
});

test("an English clip carries its words too: Books.lua can lag what the voice says", () => {
  const lua = packLua("enUS", [{ pageId: 15, file: "15", durationSec: 2.5, text: "Three crates." }]);
  assert.match(lua, /\[15\] = \{ file = "15", len = 2\.5, text = "Three crates\." \},/);
});

test("a take's own words win over the page's words today", () => {
  const lua = packLua("enUS", [{ pageId: 15, file: "15", durationSec: 2.5, text: "Edited since.", shownText: "Voiced." }]);
  assert.match(lua, /text = "Voiced\."/);
  assert.doesNotMatch(lua, /Edited since/);
});

test("a page's words today keep their paragraphs and say their tokens", () => {
  const lua = packLua("deDE", [{ pageId: 15, file: "15", durationSec: 2.5, text: "Hallo, $N.$B$BEnde." }]);
  assert.ok(lua.includes('text = "Hallo, Abenteurer.\\010\\010Ende."'));
});

test("a take with word times carries them packed, and one without carries none", () => {
  const lua = packLua("enUS", [
    { pageId: 15, file: "15", durationSec: 2.5, wordTimes: [0, 0.42, 1.5] },
    { pageId: 16, file: "16", durationSec: 1.5, wordTimes: null },
  ]);
  assert.match(lua, /\[15\] = \{ file = "15", len = 2\.5, times = "0 \.42 1\.5" \},/);
  assert.match(lua, /\[16\] = \{ file = "16", len = 1\.5 \},/);
});

test("another language's is build output, never in English's folder", () => {
  const path = lookupPath("esMX");
  assert.match(path, /build\/readables\/esMX\/Data\/Sounds\.lua$/);
  assert.doesNotMatch(path, /addons\//);
});

const CLIPS = [{ pageId: 15, file: "15", durationSec: 2.5 }];
const PAGES = [
  { pageId: "15", numeric: true, bookId: "15", pageNumber: 1, ownerKind: "object", ownerIds: [7, 8], inEnglish: true, texts: ["Hola."] },
  { pageId: "16", numeric: true, bookId: "15", pageNumber: 2, ownerKind: "item", ownerIds: [9], inEnglish: true, texts: ["Adiós."] },
];
const NAMES = [
  { kind: "gameobject", entityId: "7", name: "Registro" },
  { kind: "gameobject", entityId: "8", name: "Registro del pueblo" },
  { kind: "item", entityId: "7", name: "Not this one" },
];

test("a translated page is listed under each name its owners have in that language", () => {
  const [first, second] = localeEntries(PAGES, NAMES).known;
  assert.deepEqual(first.titles, ["Registro", "Registro del pueblo"]);
  assert.deepEqual(second.titles, []);
});

test("a language's pack carries its index, keyed on its own titles and words", () => {
  const lua = packLua("esMX", CLIPS, localeEntries(PAGES, NAMES));
  assert.match(lua, /language = "esMX"/);
  assert.ok(lua.includes(`["Registro del pueblo"] = {`));
  assert.ok(lua.includes(`[1] = { [${pageChecksum("Hola.")}] = 15 }`));
});

test("a page whose owners have no name there is still found by its words", () => {
  const lua = packLua("esMX", CLIPS, localeEntries(PAGES, NAMES));
  const loose = lua.slice(lua.indexOf("loose = {"));
  assert.ok(loose.includes(`[${pageChecksum("Adiós.")}] = 16`));
});

test("a page listed under two names is not ambiguous with itself", () => {
  const lua = packLua("esMX", CLIPS, localeEntries(PAGES, NAMES));
  const loose = lua.slice(lua.indexOf("loose = {"));
  assert.ok(loose.includes(`[${pageChecksum("Hola.")}] = 15`));
});

test("English's pack carries no index: the addon's own is English", () => {
  const lua = packLua("enUS", CLIPS);
  assert.doesNotMatch(lua, /index = \{|loose = \{/i);
  assert.match(lua, /\[15\] = \{ file = "15", len = 2\.5 \},\n\t\},\n\}\n/);
});

const MINTED = "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11";

/** An empty book info file, as book-info.mjs writes one. */
function placed() {
  const path = join(mkdtempSync(join(tmpdir(), "readables-book-info-")), "book-info.json");
  writeFileSync(path, '{ "books": {} }\n');
  return path;
}

test("a pack keeps pages English lacks out of the index older addons read", () => {
  const lua = packLua("esES", [
    { pageId: 38, file: "38", durationSec: 3 },
    { pageId: MINTED, file: MINTED, durationSec: 2 },
  ], {
    known: [{ pageId: 38, bookId: 38, pageNumber: 1, titles: ["Nota de Wiley"], texts: ["Mantorrecio:"] }],
    extra: [{ pageId: MINTED, bookId: "n1", pageNumber: 1, titles: ["Instrucciones"], texts: ["Trotamundos"] }],
  });
  const index = lua.slice(lua.indexOf("\tindex = {"), lua.indexOf("\tloose = {"));
  assert.ok(!index.includes("n0b8f4e2a"));
  assert.match(lua, /\textraIndex = \{/);
  assert.match(lua, new RegExp(`\\tplaces = \\{\\n\\t\\t\\["${MINTED}"\\] = \\{ book = "n1", number = 1 \\},`));
  assert.match(lua, /\tbooks = \{\n\t\t\["n1"\] = \{ pages = \{ "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11" \} \},/);
  assert.match(lua, /\["n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11"\] = \{ file = "n0b8f4e2a-1c1d-4f7e-9a51-2a0c9d6c7e11", len = 2/);
});

test("English's pack carries the English pages Books.lua lacks, and no empty index", () => {
  const { extra } = localeEntries([
    { pageId: MINTED, numeric: false, bookId: "n1", pageNumber: 1, ownerKind: null, ownerIds: [], inEnglish: true, texts: ["Wanderer"], ownTitle: "Instructions" },
    { pageId: "38", numeric: true, bookId: "38", pageNumber: 1, ownerKind: null, ownerIds: [], inEnglish: true, texts: ["Known"], ownTitle: "Wiley" },
  ], []);
  const lua = packLua("enUS", [{ pageId: MINTED, file: MINTED, durationSec: 2 }], { known: [], extra });
  assert.match(lua, /\textraIndex = \{\n\t\t\["Instructions"\]/);
  assert.equal(extra.length, 1);
  assert.match(lua, /\tplaces = \{/);
  assert.doesNotMatch(lua, /\n\tindex = \{|\n\tloose = \{/);
});

test("a corrected page is still found by the wording the client shows", () => {
  const { known } = localeEntries([
    { pageId: "15", numeric: true, bookId: "15", pageNumber: 1, ownerKind: null, ownerIds: [], inEnglish: true, texts: ["Texto corregido.", "Texto original."], ownTitle: "Diario" },
  ], []);
  const lua = packLua("ptBR", [], { known, extra: [] });
  assert.ok(lua.includes(`[${pageChecksum("Texto corregido.")}] = 15`));
  assert.ok(lua.includes(`[${pageChecksum("Texto original.")}] = 15`));
});

test("an absorbed page keeps the file its take was cut to under the real numeric id", () => {
  const lua = packLua("esMX", [{ pageId: 38, file: "n1b2c", durationSec: 2.5 }]);
  assert.match(lua, /\[38\] = \{ file = "n1b2c", len = /);
});

test("a pack's content is the books Books.lua does not have, pages of its books left out", () => {
  const rows = [
    { pageId: "15", bookId: "15" },
    { pageId: MINTED, bookId: "15" },
    { pageId: "16", bookId: "16" },
    { pageId: "n2page", bookId: "n2" },
  ];
  const books = bookIdsIn(booksLua([{ pageId: 15, bookId: 15, pageNumber: 1, title: "Crates", text: "Three." }]));
  assert.deepEqual([...books], [15]);
  assert.deepEqual(contentRows(rows, books).map((row) => row.pageId), [16, "n2page"]);
  assert.equal(contentRows(rows, books)[0].bookId, 16);
  assert.deepEqual(contentRows(rows, books, "retail").map((row) => row.pageId), [15, MINTED, 16, "n2page"]);
});

test("a minted book id is read back from Books.lua", () => {
  const lua = booksLua([{ pageId: MINTED, bookId: "n1", pageNumber: 1, title: "Instructions", text: "Wanderer." }]);
  assert.deepEqual([...bookIdsIn(lua)], ["n1"]);
});

test("a pack's content follows its registration, in the pack's file", () => {
  const lua = packLua("esMX", CLIPS, null, ["SpokenPackContent = SpokenPackContent or {}"]);
  assert.match(lua, /SpokenReadablesAudioPacks\[ADDON_NAME\] = pack\n\nSpokenPackContent = SpokenPackContent or \{\}\n$/);
  assert.doesNotMatch(packLua("esMX", CLIPS), /SpokenPackContent/);
});

// Needs DATABASE_URL naming a migrated test database (spoken_ci_pin), as an owner that bypasses
// row-level security; skipped without one.
test("a release's lookup lists its own team's live take of a page, and a build outside one the plain team's", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  try {
    const { sql, lit } = seed;
    const lang = seed.language();
    const a = seed.team(lang);
    const b = seed.team(lang, { packName: "slug" });
    const page = 900_000_000 + randomInt(1e8);
    const lineId = `b:${page}`;
    seed.onCleanup(`delete from "entity_name" where "lang" = ${lit(lang)}`);
    seed.onCleanup(`delete from "book_line" where "lineId" = ${lit(lineId)}`);
    seed.onCleanup(`delete from "book_page" where "lineId" = ${lit(lineId)}`);
    sql(`insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber") values (${lit(lineId)}, ${page}, ${lit(String(page))}, 1)`);
    sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
         values (${lit(lineId)}, ${lit(lang)}, 1, true, 'extracted', 'Xq Ledger', 'Words today.')`);
    seed.take({ team: a.id, source: "readables", lang, file: String(page), lineId, sha256: "a".repeat(64), shownText: "Words of A." });
    seed.take({ team: b.id, source: "readables", lang, file: String(page), lineId, sha256: "b".repeat(64), shownText: "Words of B." });

    const out = join(mkdtempSync(join(tmpdir(), "readables-lookup-")), "Sounds.lua");
    process.env.SPOKEN_RELEASE_TEAM = b.id;
    await buildLookup({ lang, out, bookInfo: placed() });
    assert.match(readFileSync(out, "utf8"), /Words of B\./);
    assert.doesNotMatch(readFileSync(out, "utf8"), /Words of A\./);
    delete process.env.SPOKEN_RELEASE_TEAM;
    await buildLookup({ lang, out, bookInfo: placed() });
    assert.match(readFileSync(out, "utf8"), /Words of A\./);
    assert.doesNotMatch(readFileSync(out, "utf8"), /Words of B\./);
  } finally {
    delete process.env.SPOKEN_RELEASE_TEAM;
    seed?.cleanup();
  }
});

test("a Retail team's lookup has Retail's words of a page both games have, a book Classic never gave out, and its own index", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  try {
    const { sql, lit } = seed;
    // Only a language Spoken builds in has an index, and those are the real ones.
    const lang = "enUS";
    const teams = { public: seed.team(lang, { packName: "slug" }), retail: seed.team(lang, { packName: "slug", game: "retail" }) };
    const page = 900_000_000 + randomInt(1e8);
    const lineId = `b:${page}`;
    const neverHad = 691;
    for (const [schema, words] of [["public", "Classic page."], ["retail", "Retail page."]]) {
      seed.onCleanup(`delete from "${schema}"."entity_name" where "name" = 'Xq ${page}'`);
      seed.onCleanup(`delete from "${schema}"."book_line" where "lineId" = ${lit(lineId)}`);
      seed.onCleanup(`delete from "${schema}"."book_page" where "lineId" = ${lit(lineId)}`);
      sql(`insert into "${schema}"."book_page" ("lineId", "pageTextId", "bookId", "pageNumber") values (${lit(lineId)}, ${page}, '${neverHad}', ${page})`);
      sql(`insert into "${schema}"."book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
           values (${lit(lineId)}, ${lit(lang)}, 1, true, 'extracted', 'Xq ${page}', ${lit(words)})`);
      seed.take({ team: teams[schema].id, source: "readables", lang, file: String(page), lineId, sha256: "a".repeat(64) });
    }
    const out = join(mkdtempSync(join(tmpdir(), "readables-lookup-")), "Sounds.lua");
    const built = async (team) => {
      process.env.SPOKEN_RELEASE_TEAM = team.id;
      await buildLookup({ lang, out, bookInfo: placed() });
      return readFileSync(out, "utf8");
    };
    const retail = await built(teams.retail);
    assert.match(retail, new RegExp(`\\[${page}\\] = \\{ file = "${page}", len = 1\\.5, text = "Retail page\\." \\}`));
    assert.doesNotMatch(retail, /Classic page/);
    assert.ok(retail.includes(`[${pageChecksum("Retail page.")}] = ${page}`));
    assert.match(retail, /\textraIndex = \{/);
    assert.doesNotMatch(await built(teams.public), new RegExp(`file = "${page}"`));
  } finally {
    delete process.env.SPOKEN_RELEASE_TEAM;
    seed?.cleanup();
  }
});

test("a voice actor team's lookup lists its recording of a page, with the page's words today", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  try {
    const { sql, lit } = seed;
    const lang = seed.language();
    const actors = seed.team(lang, { packName: "slug", kind: "va" });
    const page = 900_000_000 + randomInt(1e8);
    const lineId = `b:${page}`;
    seed.onCleanup(`delete from "entity_name" where "lang" = ${lit(lang)}`);
    seed.onCleanup(`delete from "book_line" where "lineId" = ${lit(lineId)}`);
    seed.onCleanup(`delete from "book_page" where "lineId" = ${lit(lineId)}`);
    sql(`insert into "book_page" ("lineId", "pageTextId", "bookId", "pageNumber") values (${lit(lineId)}, ${page}, ${lit(String(page))}, 1)`);
    sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
         values (${lit(lineId)}, ${lit(lang)}, 1, true, 'extracted', 'Xq Ledger', 'Words today.')`);
    seed.recording({ team: actors.id, source: "readables", lang, file: String(page), lineId, sha256: "9".repeat(64), credit: "Ada" });

    const out = join(mkdtempSync(join(tmpdir(), "readables-lookup-")), "Sounds.lua");
    process.env.SPOKEN_RELEASE_TEAM = actors.id;
    await buildLookup({ lang, out, bookInfo: placed() });
    const lua = readFileSync(out, "utf8");
    assert.match(lua, new RegExp(`\\[${page}\\] = \\{ file = "${page}", len = 2\\.5, text = "Words today\\." \\}`));
  } finally {
    delete process.env.SPOKEN_RELEASE_TEAM;
    seed?.cleanup();
  }
});

test("a language's pack carries, as content, a book contributed in that language alone", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  try {
    const { sql, lit } = seed;
    const lang = seed.language();
    const team = seed.team(lang);
    const book = `n${randomInt(1e8)}-0000-4000-8000-000000000000`;
    const pages = [`${book.slice(0, 9)}-1111-4000-8000-000000000001`, `${book.slice(0, 9)}-1111-4000-8000-000000000002`];
    seed.onCleanup(`delete from "book_line" where "lineId" in (${pages.map((page) => lit(`b:${page}`)).join(", ")})`);
    seed.onCleanup(`delete from "book_page" where "bookId" = ${lit(book)}`);
    pages.forEach((page, i) => {
      sql(`insert into "book_page" ("lineId", "bookId", "pageNumber") values (${lit(`b:${page}`)}, ${lit(book)}, ${i + 1})`);
      sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
           values (${lit(`b:${page}`)}, ${lit(lang)}, 1, true, 'contributed', 'Informe Xq', ${lit(`Página ${i + 1}.`)})`);
    });
    seed.take({ team: team.id, source: "readables", lang, file: pages[0], lineId: `b:${pages[0]}`, sha256: "c".repeat(64) });

    const out = join(mkdtempSync(join(tmpdir(), "readables-lookup-")), "Sounds.lua");
    process.env.SPOKEN_RELEASE_TEAM = team.id;
    await buildLookup({ lang, out, bookInfo: placed() });
    const lua = readFileSync(out, "utf8");
    const content = lua.slice(lua.indexOf("SpokenPackContent ="));
    assert.ok(content.includes(`addon = ADDON_NAME, language = "${lang}", section = "readables",`));
    assert.ok(content.includes(`["${book}"] = { title = "Informe Xq", pages = { "${pages[0]}", "${pages[1]}" } },`));
    assert.ok(content.includes(`["${pages[1]}"] = { book = "${book}", number = 2, text = "Página 2." },`));
    await assert.rejects(buildLookup({ lang, out, bookInfo: join(tmpdir(), "no-such-book-info.json") }),
      /make readables-book-info/);
  } finally {
    delete process.env.SPOKEN_RELEASE_TEAM;
    seed?.cleanup();
  }
});

test("the pack says its clips are Ogg, which Spoken_Readables plays by that extension", () => {
  assert.match(packLua("enUS", [{ pageId: 15, file: "15", durationSec: 2.5 }]), /^\tformat = "ogg",$/m);
});

// test_speed_pack.py rewrites this fixture as a speed pack does, so a generator change it cannot
// read fails there. Regenerate it with UPDATE_FIXTURES=1.
test("the fixture the speed-pack tests read is what the generator writes", async () => {
  const lua = packLua("enUS", [
    { pageId: 15, file: "15", durationSec: 2.5, text: "Three crates.", wordTimes: [0, 0.75, 1.5] },
    { pageId: 261, file: "261", durationSec: 30.5, text: "The Hillsbrad Town Registry." },
  ]);
  const fixture = new URL("../../../../tests/fixtures/readables/Sounds.lua", import.meta.url);
  if (process.env.UPDATE_FIXTURES) {
    await mkdir(new URL(".", fixture), { recursive: true });
    await writeFile(fixture, lua);
  }
  assert.equal(await readFile(fixture, "utf8"), lua);
});

test("a page shipped as sentence pieces lists their lengths", () => {
  const lua = packLua("enUS", [{ pageId: 7, file: "7", durationSec: 9, wordTimes: null, text: null, shownText: null, pieces: "4 5" }]);
  assert.ok(lua.includes('[7] = { file = "7", len = 9, pieces = "4 5" },'), lua);
});

test("a clip whose words and page both hold a raw token ships no words", () => {
  const raw = "Eres $gdigno:digna de esto.";
  const lua = packLua("esES", [{ pageId: 15, file: "15", durationSec: 2.5, text: raw, shownText: raw }]);
  assert.equal(lua.includes("digno"), false);
});
