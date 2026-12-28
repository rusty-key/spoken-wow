import assert from "node:assert/strict";
import { test } from "node:test";

import pg from "pg";

import { bookPages, importRetail } from "../import-retail.mjs";

const url = process.env.DATABASE_URL;
const id = 2147480001;
const page = { lineId: `b:${id}`, pageId: id, bookId: id, pageNumber: 1, pageCount: 2, title: "A Made-Up Tome",
  ownerKind: "item", ownerIds: [id], material: 0, text: "First page." };
const second = { ...page, lineId: `b:${id + 1}`, pageId: id + 1, pageNumber: 2, text: "Second page." };
const uuid = "n00000000-0000-4000-8000-00000000abcd";
const minted = { ...page, lineId: `b:${uuid}`, pageId: null, bookId: uuid, pageCount: 1, ownerKind: null, ownerIds: null, material: null };

test("whether a page can be voiced is worked out from its words", () => {
  assert.equal(bookPages({ entries: [{ ...page, text: "Dear $N," }] })[0].skipReason, "substitution");
  assert.equal(bookPages({ entries: [page] })[0].generatable, true);
});

test("a page under another's id, or in another's place, is refused", () => {
  assert.throws(() => bookPages({ entries: [{ ...page, pageId: 5 }] }), /not the line of page/);
  assert.throws(() => bookPages({ entries: [], minted: [{ ...minted, lineId: "b:12" }] }), /not the line of page/);
  assert.throws(() => bookPages({ entries: [page, { ...second, pageNumber: 1 }] }), /share/);
});

test("Retail's pages go in Retail's tables, and edits and added owners stand", { skip: !url && "DATABASE_URL is not set" }, async () => {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const db = { query: (...args) => client.query(...args), transaction: (work) => work(client) };
  try {
    await client.query("begin");
    await importRetail(db, { entries: [page, second], minted: [minted] });
    await client.query(`update "retail"."book_line" set "origin" = 'edited', "text" = 'Edited.' where "lineId" = $1`, [page.lineId]);
    await client.query(`update "retail"."book_page" set "ownerIds" = array[${id}, 9] where "lineId" = $1`, [page.lineId]);
    // The two pages trade places.
    const swapped = { entries: [{ ...page, pageNumber: 2 }, { ...second, pageNumber: 1 }], minted: [minted] };
    await importRetail(db, swapped);
    await importRetail(db, swapped);
    const { rows } = await client.query(
      `select l."text", l."isCurrent", p."pageNumber", p."ownerIds" from "retail"."book_line" l
         join "retail"."book_page" p using ("lineId") where l."lineId" = $1 order by l."version"`, [page.lineId]);
    assert.deepEqual(rows, [
      { text: "Edited.", isCurrent: true, pageNumber: 2, ownerIds: [id, 9] },
      { text: "First page.", isCurrent: false, pageNumber: 2, ownerIds: [id, 9] },
    ]);
    const { rows: own } = await client.query(`select "bookId", "material" from "retail"."book_line" where "lineId" = $1`, [minted.lineId]);
    assert.deepEqual(own, [{ bookId: null, material: 0 }]);
    const { rows: classic } = await client.query(`select 1 from "public"."book_page" where "lineId" = any($1)`,
      [[page.lineId, minted.lineId]]);
    assert.deepEqual(classic, []);
  } finally {
    await client.query("rollback");
    await client.end();
  }
});
