#!/usr/bin/env node
// Retail's book pages -> Retail's tables (docs/platform/GAMES.md).
//
//   node pipelines/readables/tools/import-retail.mjs <file.json[.gz]>

import { fileURLToPath } from "node:url";

import pg from "pg";

import { loadEnv } from "../../lib/env.mjs";
import { tableOf } from "../../lib/games.mjs";
import { grouped, inBatches, planVersions, readRetail, report } from "../../lib/retail-file.mjs";
import { isMinted, lineIdFor } from "./lib/naming.mjs";
import { decideImport, structuralDiff } from "./lib/promote.mjs";
import { isGeneratable, normaliseText } from "./lib/text.mjs";

const t = (table) => tableOf("retail", table);

/** The file's pages as they are stored. A page with no id in the client's tables is a minted one. */
export function bookPages({ entries, minted = [] }) {
  const pages = [...entries, ...minted].map((page) => {
    const right = page.pageId === null ? isMinted(page.lineId) : page.lineId === lineIdFor(page.pageId);
    if (!right) throw new Error(`${page.lineId} is not the line of page ${page.pageId}`);
    if (!page.title || !(page.pageNumber > 0)) throw new Error(`${page.lineId} has no title or page number`);
    const text = normaliseText(page.text);
    return { ...page, bookId: String(page.bookId), text, ...isGeneratable(text) };
  });
  const lines = new Set(pages.map((page) => page.lineId));
  const places = new Set(pages.map((page) => `${page.bookId}:${page.pageNumber}`));
  if (lines.size < pages.length || places.size < pages.length) throw new Error("two pages share an id or a place in a book");
  return pages;
}

/** `db` is { query, transaction }. */
export async function importRetail(db, document) {
  const pages = bookPages(document);

  // In one transaction: pages of a book may swap numbers, which is checked at the commit.
  await db.transaction((client) => client.query(
    `insert into ${t("book_page")} as p
       ("lineId", "pageTextId", "bookId", "pageNumber", "ownerKind", "ownerIds", "material")
     select "lineId", "pageId", "bookId", "pageNumber", "ownerKind", "ownerIds", "material"
       from jsonb_to_recordset($1::jsonb) as x ("lineId" text, "pageId" int, "bookId" text, "pageNumber" int,
            "ownerKind" text, "ownerIds" int[], "material" int)
     on conflict ("lineId") do update set
       "bookId" = excluded."bookId", "pageNumber" = excluded."pageNumber",
       -- Owners an accepted contribution added stay, after the file's own.
       "ownerKind" = coalesce(excluded."ownerKind", p."ownerKind"),
       "ownerIds" = case
         when excluded."ownerKind" is null then p."ownerIds"
         when excluded."ownerKind" is distinct from p."ownerKind" then excluded."ownerIds"
         else excluded."ownerIds" || array(select o from unnest(p."ownerIds") with ordinality as k (o, i)
                                            where o <> all(excluded."ownerIds") order by i)
       end,
       "material" = coalesce(excluded."material", p."material")`,
    [JSON.stringify(pages)],
  ));
  console.log(`  places in books: ${pages.length}/${pages.length}`);

  // book_line's own copy of the structure: numbered books only, and no null material.
  const lines = pages.map((page) => ({
    ...page, bookId: /^\d+$/.test(page.bookId) ? Number(page.bookId) : null, material: page.material ?? 0,
  }));
  const { rows } = await db.query(
    `select "id", "lineId", "version", "isCurrent", "origin", "text", "bookId", "pageNumber", "pageCount",
            "title", "ownerKind", "ownerIds", "material", "generatable", "skipReason"
       from ${t("book_line")} where "lang" = 'enUS'`,
  );
  const stored = grouped(rows, (row) => row.lineId);
  const { write, counts } = planVersions(lines, stored, {
    idOf: (line) => line.lineId,
    same: (row, line) => row.text === line.text,
    yields: (row) => decideImport(row, { text: null }).action === "promote",
  });

  const columns = `"pageId", "bookId", "pageNumber", "pageCount", "title", "ownerKind", "ownerIds", "material", "generatable", "skipReason"`;
  const types = `"pageId" int, "bookId" int, "pageNumber" int, "pageCount" int, "title" text, "ownerKind" text,
                 "ownerIds" int[], "material" int, "generatable" boolean, "skipReason" text`;
  const moved = lines.flatMap((line) => {
    const current = stored.get(line.lineId)?.find((row) => row.isCurrent);
    if (!current) return [];
    // Whether an edited text can be voiced is that text's own answer.
    const { generatable, skipReason } = current.text === line.text ? line : current;
    const next = { ...line, generatable, skipReason };
    return Object.keys(structuralDiff(current, next)).length ? [{ ...next, id: current.id }] : [];
  });
  await inBatches(db, "pages moved", moved, (client, batch) => client.query(
    `update ${t("book_line")} l
        set (${columns}) = (select ${columns.replaceAll(/"(\w+)"/g, 'x."$1"')})
       from jsonb_to_recordset($1::jsonb) as x ("id" bigint, ${types}) where l."id" = x."id"`,
    [JSON.stringify(batch)],
  ));
  await inBatches(db, "pages", write, async (client, batch) => {
    await client.query(
      `update ${t("book_line")} set "isCurrent" = false
        where "lang" = 'enUS' and "isCurrent" and "lineId" = any($1::text[])`,
      [batch.filter((line) => line.isCurrent).map((line) => line.lineId)],
    );
    await client.query(
      `insert into ${t("book_line")} ("lineId", "lang", "version", "isCurrent", "origin", "text", ${columns})
       select "lineId", 'enUS', "version", "isCurrent", 'extracted', "text", ${columns}
         from jsonb_to_recordset($1::jsonb) as x ("lineId" text, "version" int, "isCurrent" boolean, "text" text, ${types})`,
      [JSON.stringify(batch)],
    );
  });
  report("pages", counts);
}

async function main() {
  const [file] = process.argv.slice(2);
  if (!file) throw new Error("usage: import-retail.mjs <file.json[.gz]>");
  await loadEnv("readables");
  if (!process.env.DATABASE_URL) throw new Error("set DATABASE_URL: Retail's books live in Postgres");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const transaction = async (work) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await work(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  };
  try {
    await importRetail({ query: (...args) => pool.query(...args), transaction }, await readRetail(file));
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`error: ${error.message}`);
    process.exitCode = 1;
  });
}
