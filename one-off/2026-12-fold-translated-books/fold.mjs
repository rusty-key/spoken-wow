#!/usr/bin/env node
// ONE-OFF. Kept for the record; see README.md here and ../README.md. Not maintained.
//
//   node fold.mjs            does all of it in one transaction, reports, and rolls back
//   node fold.mjs --apply    the same, and commits
//
// run.sh runs it on the droplet. Needs DATABASE_URL, and pg from the release's node_modules.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { absorb } from "../../pipelines/readables/tools/lib/absorb.mjs";

const require = createRequire(path.join(process.env.NODE_PATH || "/srv/spoken/current/apps/web/node_modules", "x.js"));
const { Client } = require("pg");

const apply = process.argv.includes("--apply");
const folds = Object.entries(JSON.parse(readFileSync(new URL("folds.json", import.meta.url), "utf8")));
const norm = (text) => (text ?? "").replace(/\s+/g, " ").trim();
/** Longer than the "<this page is missing>" notes a client shows. */
const REAL_TEXT = 40;
/** A Horde client shows the elven books scrambled into these. */
const ELVISH = /\b(?:fandu|shando|neph'o|neph'anis|ethala|banthalos?|thoribas?|dor'ana'badu|t'as'e|mandalas?|ishura|ash'therod|alah'ni|dath'anar|eraburis?|shar'adore|shari'adune|belore|thori'dal)\b/gi;
/** Whether a text is the page in its language: not a note, not scrambled, not the English. */
const readable = (text, english) =>
  norm(text).length > REAL_TEXT && (text.match(ELVISH) ?? []).length < 4 && norm(text) !== norm(english);

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const q = async (sql, params) => (await client.query(sql, params)).rows;
const count = async (sql) => (await q(`select count(*)::int as n from (${sql}) x`))[0].n;

await client.query("begin");
// Better to fail than to queue the site's own writes behind this.
await client.query(`set local lock_timeout = '10s'`);
await client.query(`select set_config('spoken.team', '*', true)`);

const stats = async () => ({
  books: await count(`select distinct "bookId" from book_page where "aliasOf" is null`),
  texts: await count(`select 1 from book_line`),
  takes: await count(`select 1 from take where source = 'readables'`),
  currentTakes: await count(`select 1 from take where source = 'readables' and "isCurrent"`),
});
const before = await stats();

const books = new Map();
for (const page of await q(`select "lineId", "bookId", "pageNumber", "ownerKind", "ownerIds" from book_page where "aliasOf" is null`)) {
  if (!books.has(page.bookId)) books.set(page.bookId, []);
  books.get(page.bookId).push(page);
}
/** lineId -> lang -> its current { text, origin } */
const lines = new Map();
for (const { lineId, lang, text, origin } of await q(`select "lineId", lang, text, origin from book_line where "isCurrent"`)) {
  if (!lines.has(lineId)) lines.set(lineId, new Map());
  lines.get(lineId).set(lang, { text, origin });
}

const done = { pages: 0, moved: 0, owners: 0, replaced: 0, kept: 0 };
const skipped = [];
const conflicts = [];

/** Where both pages have the language in different words: which stays, and its take with it. */
async function settle(page, target, lang, theirs, ours) {
  // The addon finds a page by its current text and the world database's, so a client's own
  // words stay findable over the database's only as the current text.
  const english = lang === "enUS" ? null : lines.get(target.lineId).get("enUS")?.text;
  const [good, had] = [readable(theirs.text, english), readable(ours.text, english)];
  const theirsWins = good && (!had || (theirs.origin === "contributed" && ours.origin === "extracted"));
  if (theirsWins) {
    await client.query(`update book_line set "isCurrent" = false where "lineId" = $1 and lang = $2 and "isCurrent"`, [target.lineId, lang]);
    lines.get(target.lineId).set(lang, theirs);
    done.replaced++;
  } else done.kept++;
  const [keep, drop] = theirsWins ? [page, target] : [target, page];
  await client.query(
    `update take d set "isCurrent" = false
      where d."lineId" = $1 and d.lang = $3 and d.source = 'readables' and d."isCurrent"
        and exists (select 1 from take k where k."lineId" = $2 and k.lang = $3 and k.source = 'readables'
                       and k."isCurrent" and k."teamId" = d."teamId")`,
    [drop.lineId, keep.lineId, lang],
  );
}

const started = Date.now();
for (const [i, [from, to]] of folds.entries()) {
  const source = books.get(from);
  const targets = books.get(to);
  if (!source || !targets) {
    skipped.push(`${from} -> ${to}: ${source ? "the English book has no live page" : "already folded or gone"}`);
    continue;
  }
  for (const page of source.sort((a, b) => a.pageNumber - b.pageNumber)) {
    const target = targets.find((t) => t.pageNumber === page.pageNumber);
    if (!target) {
      await client.query(`update book_page set "bookId" = $2 where "lineId" = $1`, [page.lineId, to]);
      targets.push({ ...page, bookId: to });
      done.moved++;
      continue;
    }
    if (page.ownerIds?.length) {
      if (!target.ownerIds?.length) {
        await client.query(`update book_page set "ownerKind" = $2, "ownerIds" = $3 where "lineId" = $1`, [target.lineId, page.ownerKind, page.ownerIds]);
        Object.assign(target, { ownerKind: page.ownerKind, ownerIds: page.ownerIds });
        done.owners++;
      } else if (page.ownerKind !== target.ownerKind || !page.ownerIds.some((id) => target.ownerIds.includes(id))) {
        conflicts.push(`${page.lineId} (${page.ownerKind} ${page.ownerIds}) -> ${target.lineId} (${target.ownerKind} ${target.ownerIds})`);
      }
    }
    if (!lines.has(target.lineId)) lines.set(target.lineId, new Map());
    for (const [lang, theirs] of lines.get(page.lineId) ?? []) {
      const ours = lines.get(target.lineId).get(lang);
      if (!ours) lines.get(target.lineId).set(lang, theirs);
      else if (norm(ours.text) !== norm(theirs.text)) await settle(page, target, lang, theirs, ours);
    }
    await absorb(client, { from: page.lineId, to: target.lineId });
    done.pages++;
  }
  if ((i + 1) % 50 === 0 || i + 1 === folds.length) {
    const left = Math.round(((Date.now() - started) / (i + 1)) * (folds.length - i - 1) / 1000);
    console.log(`  ${i + 1}/${folds.length} books, ${left} s left`);
  }
}

const after = await stats();
console.table({ before, after });
console.log(done);
for (const line of skipped) console.log("skipped:", line);
for (const line of conflicts) console.log("different owners:", line);

const problems = {
  "texts lost": before.texts - after.texts,
  "takes lost": before.takes - after.takes,
  "lines without exactly one current text": await count(
    `select 1 from book_line group by "lineId", lang having count(*) filter (where "isCurrent") <> 1`,
  ),
  "lines with two current takes in one team": await count(
    `select 1 from take where source = 'readables' and "isCurrent" group by "lineId", lang, "teamId" having count(*) > 1`,
  ),
  "aliases of an alias": await count(`select 1 from book_page a join book_page b on b."lineId" = a."aliasOf" where b."aliasOf" is not null`),
};
const bad = Object.entries(problems).filter(([, n]) => n !== 0);
for (const [what, n] of bad) console.log(`PROBLEM: ${n} ${what}`);

const commit = apply && bad.length === 0;
await client.query(commit ? "commit" : "rollback");
console.log(commit ? "COMMITTED" : apply ? "ROLLED BACK because of the problems above" : "rolled back: a dry run, nothing changed");
await client.end();
process.exit(bad.length ? 1 : 0);
