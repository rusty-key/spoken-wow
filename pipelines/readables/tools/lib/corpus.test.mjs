import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { test } from "node:test";

import pg from "pg";

import { seedDatabase } from "../../../lib/test-db.mjs";
import { corpusSql } from "./corpus.mjs";

// Needs DATABASE_URL naming a migrated test database; skipped without one.
test("every page in any language is one row, its English line where it has one", {
  skip: process.env.DATABASE_URL ? false : "DATABASE_URL is not set",
}, async () => {
  const seed = seedDatabase();
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { sql, lit } = seed;
    const book = `n${randomInt(1e8)}-0000-4000-8000-000000000000`;
    const pages = [1, 2].map((n) => `${book.slice(0, 9)}-2222-4000-8000-00000000000${n}`);
    seed.onCleanup(`delete from "book_line" where "lineId" in (${pages.map((page) => lit(`b:${page}`)).join(", ")})`);
    seed.onCleanup(`delete from "book_page" where "bookId" = ${lit(book)}`);
    pages.forEach((page, i) => sql(`insert into "book_page" ("lineId", "bookId", "pageNumber") values (${lit(`b:${page}`)}, ${lit(book)}, ${i + 1})`));
    const line = (page, lang, text) => sql(`insert into "book_line" ("lineId", "lang", "version", "isCurrent", "origin", "title", "text")
      values (${lit(`b:${page}`)}, ${lit(lang)}, 1, true, 'contributed', 'Xq Report', ${lit(text)})`);
    line(pages[0], "esMX", "Uno.");
    line(pages[0], "enUS", "One.");
    line(pages[1], "esMX", "Dos.");

    const rows = (await pool.query(corpusSql(undefined, { anyLanguage: true }))).rows.filter((row) => row.bookId === book);
    assert.deepEqual(rows.map((row) => [row.pageId, row.lang, row.text, row.bookTitle]),
      [[pages[0], "enUS", "One.", "Xq Report"], [pages[1], "esMX", "Dos.", "Xq Report"]]);
    const spanish = (await pool.query(corpusSql(), ["esMX"])).rows.filter((row) => row.bookId === book);
    assert.deepEqual(spanish.map((row) => row.text), ["Uno.", "Dos."]);
  } finally {
    await pool.end();
    seed.cleanup();
  }
});
