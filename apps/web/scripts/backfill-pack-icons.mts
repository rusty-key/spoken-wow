/**
 * Give official teams' packs the icons they ship today, from the repo's badged 512px artwork, where
 * the team has set none.
 *
 *   cd apps/web
 *   DATABASE_URL=postgres://… npx tsx --conditions=react-server scripts/backfill-pack-icons.mts [--dry-run]
 *
 * DATABASE_URL is required and never read from .env: the point is to aim it at a database on
 * purpose. Each section shows "new pack icon" until its next release, which ships the art at the
 * size uploads do.
 */
import { fileURLToPath } from "node:url";

import { closeDb } from "@/lib/db";
import { backfillPackIcons } from "@/lib/pack-icons/backfill";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is unset -- say which database to write to.");
  process.exit(2);
}

const dryRun = process.argv.includes("--dry-run");
const root = fileURLToPath(new URL("../../..", import.meta.url));
try {
  const done = await backfillPackIcons(root, { dryRun });
  for (const { slug, lang, section, path } of done) console.log(`${slug} ${lang} ${section}: ${path}`);
  console.log(`${done.length} icons ${dryRun ? "would be set" : "set"}`);
} finally {
  await closeDb();
}
