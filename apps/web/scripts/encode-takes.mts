/**
 * Encode every live take that has no Ogg yet.
 *
 *   cd apps/web
 *   DATABASE_URL=postgres://… npx tsx --conditions=react-server \
 *     scripts/encode-takes.mts [--dry-run] [--jobs=<n>] [--team=<slug> --profile=<profile>] [places readables bosses]
 *
 * A release stops on a live take without an Ogg, and a press encodes for only 30 seconds, so
 * takes committed before their section's packs shipped Ogg are encoded here with no time limit.
 * A release does not ship this script: run it from a checkout against production, as
 * docs/platform/TEAMS.md (*Pack encoding*) says, so it reads and writes the archive as the site does.
 * DATABASE_URL is never read from .env, so it is aimed at a database on purpose. A take that
 * fails is in its language's activity log, and a second run tries it again.
 *
 * Each team's takes are encoded in its own profile, with their voices' effects. --team with --profile encodes that team's in
 * another, before the team switches to it (docs/platform/TEAMS.md, *Pack encoding*).
 */
import { ALL_TEAMS, closeDb, queryIn, type TeamId } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { SOURCES, type Source } from "@/lib/sections";
import { encodeMissingForPack } from "@/lib/takes/encode";

import { progress } from "../../../pipelines/lib/bulk.mjs";
import { KEY_SQL, profileOption } from "./profile-option.mts";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is unset -- say which database to write to.");
  process.exit(2);
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const ahead = await profileOption(args);
// Takes encoded at once. Run from a workstation, each mostly waits on the bucket and the database.
const jobs = Number(args.find((arg) => arg.startsWith("--jobs="))?.slice("--jobs=".length) ?? 1);
if (!Number.isInteger(jobs) || jobs < 1) {
  console.error("--jobs takes a whole number of takes to encode at once, 1 or more");
  process.exit(2);
}
const named = args.filter((arg) => arg !== "--dry-run" && !/^--(team|profile|jobs)=/.test(arg));
const unknown = named.filter((arg) => !(SOURCES as readonly string[]).includes(arg));
if (unknown.length) {
  console.error(`not a section: ${unknown.join(", ")}`);
  process.exit(2);
}
const sources = (named.length ? named : ["places", "readables", "bosses"]) as Source[];

/** Live takes per language and team with no usable Ogg, as encodeMissingForPack finds them. */
async function missing(source: Source): Promise<{ lang: Lang; teamId: TeamId; count: number }[]> {
  return queryIn(
    ALL_TEAMS,
    `select t."lang", t."teamId", count(distinct (t."sha256", enc."key"))::int as "count"
       from "take" t
       cross join lateral (select ${KEY_SQL} as "key") enc
       left join "take_encoding" e
         on e."source" = t."source" and e."sha256" = t."sha256" and e."profile" = enc."key"
      where t."source" = $1 and t."isCurrent" and t."sha256" is not null
        and coalesce(e."durationSec", 0) <= 0 and ($2::uuid is null or t."teamId" = $2)
      group by t."lang", t."teamId"
      order by t."lang"`,
    [source, ahead?.team ?? null, ahead?.profile ?? null],
  );
}

// A day: unbounded in practice, and under setTimeout's limit, past which Node fires it at once.
const BUDGET_MS = 24 * 60 * 60_000;

let encoded = 0;
let found = 0;
for (const source of sources) {
  for (const { lang, teamId, count } of await missing(source)) {
    console.log(`${source} ${lang} (team ${teamId}): ${count} takes without an Ogg`);
    found += count;
    if (dryRun) continue;
    const bar = progress("encoded", count);
    // 500 at a time, the ones that failed before last. Once a round tries none that had not and
    // encodes none, every take has had its turn: a rerun after an outage finds only takes that
    // failed before, and goes on while they encode.
    for (;;) {
      const round = await encodeMissingForPack(source, lang, teamId, BUDGET_MS, ahead?.profile, jobs, () => bar.add(1));
      encoded += round.encoded;
      if (round.fresh === 0 && round.encoded === 0) break;
    }
    bar.end();
  }
}

if (!dryRun && encoded < found) {
  console.log(`${found - encoded} takes could not be encoded: their errors are in the activity log`);
}
await closeDb();
