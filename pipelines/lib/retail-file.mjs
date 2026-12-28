// What the importers of Retail's places, bosses and books share (docs/platform/GAMES.md).

import { readFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

/** A file of Retail's text, gzipped if its name ends in `.gz`. The ids are Classic's too, so a
 * file that does not say whose it is could be either's, and is refused. */
export async function readRetail(path) {
  const raw = await readFile(path);
  const document = JSON.parse(path.endsWith(".gz") ? gunzipSync(raw) : raw);
  if (document.game !== "retail") throw new Error(`${path} does not say "game": "retail", so it may be Classic's`);
  return document;
}

/** Naming a place or an owner takes a lock until the commit, and Postgres has room for a few
 * thousand, so rows are written a batch to a transaction. A run that stops halfway can be run again. */
const BATCH = 500;

export async function inBatches(db, what, rows, write) {
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH);
    await db.transaction((client) => write(client, batch));
    console.log(`  ${what}: ${start + batch.length}/${rows.length}`);
  }
}

/**
 * Which versions an import writes. `stored` is each line's versions, { id, version, isCurrent },
 * by id; `same(row, incoming)` whether a version already says it; `yields(current)` whether the
 * live version gives way. One that does not stays live, with the new text once beneath it.
 *
 * @returns {{ write: object[], counts: { new: number, changed: number, kept: number, unchanged: number } }}
 */
export function planVersions(incoming, stored, { idOf, same, yields }) {
  const counts = { new: 0, changed: 0, kept: 0, unchanged: 0 };
  const write = [];
  for (const entry of incoming) {
    const versions = stored.get(idOf(entry)) ?? [];
    const current = versions.find((row) => row.isCurrent);
    const live = !current || yields(current);
    if ((current && same(current, entry)) || (!live && versions.some((row) => same(row, entry)))) {
      counts.unchanged++;
      continue;
    }
    counts[!current ? "new" : live ? "changed" : "kept"]++;
    write.push({ ...entry, version: Math.max(0, ...versions.map((row) => row.version)) + 1, isCurrent: live });
  }
  return { write, counts };
}

export function grouped(rows, idOf) {
  const out = new Map();
  for (const row of rows) out.set(idOf(row), [...(out.get(idOf(row)) ?? []), row]);
  return out;
}

export const report = (what, counts) =>
  console.log(`${what}: ${counts.new} new, ${counts.changed} changed, ${counts.unchanged} unchanged, ` +
    `${counts.kept} kept as edited on the site`);
