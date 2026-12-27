/**
 * Every statement the bulk run needs: which takes are measured, which variants are waiting, made and
 * decided. ./worker decides what to do; this decides what is written.
 */
import "server-only";

import { audioRelPath } from "@/lib/audio";
import { ALL_TEAMS, queryIn, type TeamId } from "@/lib/db";
import { INFILL_MODEL } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { corpus } from "@/lib/quests/catalogue";
import type { HeardVariants } from "@/lib/reports/context";
import { queryAs, readAs, asTeamOf } from "@/lib/teams/store";
import { PROFILE } from "@/lib/takes/encode";
import { fishCost } from "@/lib/voices/fish";

import { DECIDED_VARIANTS_SQL } from "../../../../../scripts/lib/infill.mjs";
import type { Shipped } from "./encode";
import type { Phrase } from "./phrases";
import { readersFor, type Side } from "./readers";
import { questSides } from "./sides";
import type { InfillRun, InfillVariant } from "./types";
import type { Made, Measure } from "./voice";
import { kindsIn, readerName, wordsOf, type Reader } from "./words";

type RunFile = { file: string; side: Side | null };

/** Measured at 8.4 KB a second over the live takes, for a take whose encoding is not recorded. */
const BYTES_PER_SEC = 8_400;

/** A plan counts only for the audio that is live now. */
const LIVE_PLAN = `"infill_plan" p join "take" t
    on t."source" = 'quests' and t."lang" = p."lang" and t."file" = p."file" and t."isCurrent" and t."sha256" = p."sha256" and t."teamId" = p."teamId"`;

/** Longer than a variant's requests may take, so only a dead process's work is made again. */
const LEASE = "5 minutes";

/** Each phrase and reader's standing: an open or undecided attempt, or its newest decision. */
const NEWEST = `select distinct on ("planId", "phrase", "race", "class") "planId", "phrase", "race", "class", "state", "flag"
    from "infill_variant"
   order by "planId", "phrase", "race", "class", ("state" in ('waiting', 'making', 'made')) desc, "decidedAt" desc nulls last, "id" desc`;

/** Approved variants, with their team's profile, that are not encoded in it yet. */
const UNENCODED = `(${DECIDED_VARIANTS_SQL}) v
  join ${LIVE_PLAN} on p."id" = v."planId"
  join "team" m on m."id" = p."teamId"
 cross join lateral (select coalesce(m."packProfile", '${PROFILE}') as "profile") f
 where v."state" = 'approved' and (
   not exists (select 1 from "infill_encoding" e where e."variantId" = v."id" and e."profile" = f."profile")
   or not exists (select 1 from "infill_pieces" c where c."planId" = p."id" and c."profile" = f."profile"))`;

/** Every voiced line with $r or $c, with the one side whose pack carries it, or null for both. */
async function filesToSay(): Promise<RunFile[]> {
  const [{ lines }, sides] = await Promise.all([corpus(BASE_LANG), questSides()]);
  const found = new Map<string, Side | null>();
  for (const line of lines) {
    if (!line.generatable || kindsIn(line.originalText).length === 0) continue;
    const file = audioRelPath(line);
    const side = (line.questId !== null && file.startsWith("quests/") && sides.get(line.questId)) || null;
    // A file two packs' lines name ships in Shared, for both sides.
    found.set(file, found.has(file) && found.get(file) !== side ? null : side);
  }
  const live = await readAs<{ file: string }>(
    BASE_LANG,
    `select "file" from "take" where "source" = 'quests' and "lang" = $1 and "isCurrent" and "sha256" is not null and "file" = any($2)`,
    [BASE_LANG, [...found.keys()]],
  );
  return live.map(({ file }) => ({ file, side: found.get(file)! }));
}

/**
 * Starts measuring every line. False while a run is busy. Only a plan with a variant someone paid for
 * is kept: any other may be blocked by a failure that has passed, or by a line corrected since.
 */
export async function prepareRun(userId: string): Promise<boolean> {
  const files = await filesToSay();
  return asTeamOf(BASE_LANG, async (client) => {
    const { rowCount } = await client.query(
      `insert into "infill_run" ("lang", "state", "files", "createdBy") values ($1, 'measuring', $2, $3)
       on conflict ("teamId") do update set "state" = 'measuring', "files" = excluded."files", "problem" = null,
          "creditAtStart" = null, "createdBy" = excluded."createdBy", "createdAt" = now()
        where "infill_run"."state" = 'ready'`,
      [BASE_LANG, JSON.stringify(files), userId],
    );
    if (rowCount !== 1) return false;
    await client.query(
      `delete from "infill_plan" p
        where not exists (select 1 from "infill_variant" v where v."planId" = p."id" and v."state" <> 'failed')`,
    );
    return true;
  });
}

type PlanRow = {
  id: string; file: string; shown: string; durationSec: number; side: Side | null; blocked: string | null; phrases: Phrase[]; bytes: number | null;
};

const livePlans = () =>
  readAs<PlanRow>(
    BASE_LANG,
    `select p."id"::text as "id", p."file", p."shown", p."durationSec"::float8 as "durationSec", p."side", p."blocked", p."phrases",
            (select e."bytes" from "take_encoding" e where e."source" = 'quests' and e."sha256" = p."sha256" order by e."id" desc limit 1) as "bytes"
       from ${LIVE_PLAN} where p."lang" = $1`,
    [BASE_LANG],
  );

type Wanted = Reader & { planId: string; phrase: number };
const wantedKey = ({ planId, phrase, race, class: own }: Wanted) => `${planId}:${phrase}:${race ?? ""}:${own ?? ""}`;

const wantedOf = (plan: PlanRow): Wanted[] =>
  plan.phrases.flatMap(({ kinds }, phrase) => readersFor(kinds, plan.side).map((reader) => ({ planId: plan.id, phrase, ...reader })));

/** What the page shows of the run, or null before the first. */
export async function runStatus(): Promise<InfillRun | null> {
  const [run] = await readAs<Pick<InfillRun, "state" | "problem" | "creditAtStart" | "lines">>(
    BASE_LANG,
    `select "state", "problem", "creditAtStart"::float8 as "creditAtStart", jsonb_array_length("files") as "lines" from "infill_run"`,
  );
  if (!run) return null;
  const [plans, standing, [{ baseBytes }], unencoded] = await Promise.all([
    livePlans(),
    readAs<Wanted & { state: InfillVariant["state"]; flag: string | null }>(
      BASE_LANG,
      `select n."planId"::text as "planId", n."phrase", n."race", n."class", n."state", n."flag" from (${NEWEST}) n
        where n."planId" in (select p."id" from ${LIVE_PLAN})`,
    ),
    readAs<{ baseBytes: number }>(
      BASE_LANG,
      `select coalesce(sum(e."bytes"), 0)::float8 as "baseBytes" from "take" t
         join lateral (select "bytes" from "take_encoding" where "source" = t."source" and "sha256" = t."sha256" order by "id" desc limit 1) e on true
        where t."source" = 'quests' and t."lang" = $1 and t."isCurrent"`,
      [BASE_LANG],
    ),
    readAs<{ file: string; reason: string | null; count: number }>(
      BASE_LANG,
      `select p."file", p."encodeError" as "reason", count(*)::int as "count" from ${UNENCODED} group by p."id" order by p."file"`,
    ),
  ]);
  const have = new Map(standing.map((row) => [wantedKey(row), row]));
  const counts: InfillRun["counts"] = { waiting: 0, making: 0, made: 0, flagged: 0, approved: 0, rejected: 0, failed: 0 };
  for (const { state, flag } of standing) counts[state === "made" && flag ? "flagged" : state]++;
  let [total, missing, costUsd, addedBytes] = [0, 0, 0, 0];
  for (const plan of plans) {
    const rate = plan.bytes && plan.durationSec > 0 ? plan.bytes / plan.durationSec : BYTES_PER_SEC;
    const words = wordsOf(plan.shown);
    for (const wanted of wantedOf(plan)) {
      const { window, placeholders, start, end } = plan.phrases[wanted.phrase];
      total++;
      addedBytes += (end - start) * rate;
      const state = have.get(wantedKey(wanted))?.state;
      if (state && state !== "failed") continue;
      missing++;
      const sent = Buffer.byteLength(words.slice(window.from, window.to).join(" "));
      costUsd += fishCost(INFILL_MODEL, sent * placeholders.length) ?? 0;
    }
  }
  return {
    ...run, counts, total, missing, costUsd, addedBytes,
    growth: baseBytes > 0 ? addedBytes / baseBytes : null,
    measured: plans.length,
    encoding: unencoded.reduce((sum, { count }) => sum + count, 0),
    stuck: unencoded.flatMap(({ file, reason }) => (reason ? [{ file, reason }] : [])),
    blocked: plans.filter((plan) => plan.blocked).map(({ file, blocked }) => ({ file, reason: blocked! })),
  };
}

const TRIAL_LINES = 20;

/** Queues every variant with no attempt standing, on `userId`'s key. A rejected one stands. Returns how many. */
export async function startRun(userId: string, trial: boolean, credit: number | null): Promise<number> {
  const plans = (await livePlans()).filter((plan) => !plan.blocked);
  return asTeamOf(BASE_LANG, async (client) => {
    const { rowCount: free } = await client.query(
      `update "infill_run" set "state" = 'making', "problem" = null, "createdBy" = $1, "creditAtStart" = $2 where "state" = 'ready'`,
      [userId, credit],
    );
    if (free !== 1) return 0;
    // Left by a process that died after the run was cancelled: nothing else would ever free its place.
    await client.query(`delete from "infill_variant" where "state" = 'making' and "claimedAt" < now() - interval '${LEASE}'`);
    const { rows } = await client.query<Wanted>(
      `select "planId"::text as "planId", "phrase", "race", "class" from (${NEWEST}) n where "state" <> 'failed'`,
    );
    const standing = new Set(rows.map(wantedKey));
    const missing = plans
      .map((plan) => ({ file: plan.file, wanted: wantedOf(plan).filter((each) => !standing.has(wantedKey(each))) }))
      .filter(({ wanted }) => wanted.length > 0);
    const chosen = trial ? spread(missing, TRIAL_LINES) : missing;
    const { rowCount } = await client.query(
      `insert into "infill_variant" ("planId", "phrase", "race", "class", "createdBy")
       select w."planId", w."phrase", w."race", w."class", $2
         from jsonb_to_recordset($1::jsonb) as w("planId" bigint, "phrase" integer, "race" text, "class" text)
       on conflict do nothing`,
      [JSON.stringify(chosen.flatMap(({ wanted }) => wanted)), userId],
    );
    if (!rowCount) await client.query(`update "infill_run" set "state" = 'ready'`);
    return rowCount ?? 0;
  });
}

/** `count` of `all`, evenly spaced in file order, so a trial is not twenty lines of one quest. */
function spread<T extends { file: string }>(all: T[], count: number): T[] {
  if (all.length <= count) return all;
  const sorted = [...all].sort((a, b) => a.file.localeCompare(b.file));
  return Array.from({ length: count }, (_, i) => sorted[Math.floor((i * sorted.length) / count)]);
}

export async function pauseRun(): Promise<void> {
  await queryAs(BASE_LANG, `update "infill_run" set "state" = 'paused', "problem" = null where "state" = 'making'`);
}

export async function resumeRun(userId: string): Promise<void> {
  await asTeamOf(BASE_LANG, async (client) => {
    await client.query(`update "infill_variant" set "createdBy" = $1 where "state" = 'waiting'`, [userId]);
    await client.query(`update "infill_run" set "state" = 'making', "problem" = null, "createdBy" = $1 where "state" = 'paused'`, [userId]);
  });
}

/** Drops what is waiting. A variant already being made finishes, since it is already paid for. */
export async function cancelRun(): Promise<void> {
  await asTeamOf(BASE_LANG, async (client) => {
    await client.query(`delete from "infill_variant" where "state" = 'waiting'`);
    await client.query(`update "infill_run" set "state" = 'ready', "problem" = null where "state" in ('making', 'paused')`);
  });
}

// The worker's. It acts for every team, so each statement names the team it found.

export type OpenRun = { teamId: TeamId; state: "measuring" | "making"; createdBy: string | null };

export const openRuns = () =>
  queryIn<OpenRun>(ALL_TEAMS, `select "teamId", "state", "createdBy" from "infill_run" where "state" in ('measuring', 'making') order by "createdAt"`);

export type ToMeasure = RunFile & { sha256: string; sentences: number[] };

/** Up to `limit` of the run's live takes with no plan. With none left, the run is ready. */
export async function takesToMeasure(team: TeamId, limit: number): Promise<ToMeasure[]> {
  const rows = await queryIn<Omit<ToMeasure, "sentences"> & { lengths: number[] | null }>(
    team,
    `select f."file", f."side", t."sha256",
            (select "lengthsSec"::float8[] from "take_pieces" c where c."source" = 'quests' and c."sha256" = t."sha256" order by c."id" desc limit 1) as "lengths"
       from "infill_run" r
      cross join lateral jsonb_to_recordset(r."files") as f("file" text, "side" text)
       join "take" t on t."source" = 'quests' and t."lang" = r."lang" and t."file" = f."file" and t."isCurrent" and t."sha256" is not null
      where r."state" = 'measuring'
        and not exists (select 1 from "infill_plan" p
                         where p."lang" = r."lang" and p."file" = f."file" and p."sha256" = t."sha256" and p."side" is not distinct from f."side")
      order by f."file" limit $1`,
    [limit],
  );
  if (rows.length === 0) await queryIn(team, `update "infill_run" set "state" = 'ready' where "state" = 'measuring'`);
  return rows.map(({ lengths, ...row }) => {
    let at = 0;
    return { ...row, sentences: (lengths ?? []).slice(0, -1).map((length) => (at += length)) };
  });
}

export async function savePlan(
  team: TeamId,
  { file, side, sha256 }: ToMeasure,
  take: { version: number; shown: string },
  measure: Measure,
): Promise<void> {
  const plan = measure.blocked === null ? measure : { cuts: [], joined: [], phrases: [] };
  await queryIn(
    team,
    `insert into "infill_plan" ("lang", "file", "takeVersion", "sha256", "side", "blocked", "shown", "durationSec", "cuts", "joined", "phrases")
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict ("teamId", "lang", "file", "sha256") do update set "side" = excluded."side"`,
    [
      BASE_LANG, file, take.version, sha256, side, measure.blocked, take.shown, measure.durationSec,
      JSON.stringify(plan.cuts), JSON.stringify(plan.joined), JSON.stringify(plan.phrases),
    ],
  );
}

export type Claimed = Reader & { id: string; file: string; takeVersion: number; phrase: Phrase; attempts: number; reclaimed: boolean };

/**
 * The next variant to make, or null. One whose take was replaced since is dropped unbought. With
 * nothing left waiting or being made, the run is ready again.
 */
export async function claimVariant(team: TeamId): Promise<Claimed | null> {
  await queryIn(
    team,
    `delete from "infill_variant" v where v."state" = 'waiting' and not exists (select 1 from ${LIVE_PLAN} where p."id" = v."planId")`,
  );
  const [claimed] = await queryIn<Claimed>(
    team,
    `update "infill_variant" v set "state" = 'making', "claimedAt" = now(), "attempts" = v."attempts" + 1
       from "infill_plan" p, (
        select w."id", w."state" = 'making' as "reclaimed" from "infill_variant" w
         where (w."state" = 'waiting' or (w."state" = 'making' and w."claimedAt" < now() - interval '${LEASE}'))
           and exists (select 1 from "infill_run" where "state" = 'making')
         order by w."id" limit 1 for update skip locked) next
      where p."id" = v."planId" and v."id" = next."id"
     returning v."id"::text as "id", v."race", v."class", v."attempts", next."reclaimed", p."file", p."takeVersion", p."phrases" -> v."phrase" as "phrase"`,
  );
  if (claimed) return claimed;
  await queryIn(
    team,
    `update "infill_run" set "state" = 'ready' where "state" = 'making'
        and not exists (select 1 from "infill_variant" where "state" in ('waiting', 'making'))`,
  );
  return null;
}

export async function saveMade(team: TeamId, id: string, made: Made): Promise<void> {
  await queryIn(
    team,
    `update "infill_variant" set "state" = 'made', "said" = $2, "masterSha256" = $3, "lengthSec" = $4, "spans" = $5, "flag" = $6, "error" = null
      where "id" = $1 and "state" = 'making'`,
    [id, made.said, made.masterSha256, made.lengthSec, JSON.stringify(made.spans), made.flag],
  );
}

/** Puts one back in line, or drops it when its run was cancelled meanwhile: nothing would claim it. */
export async function releaseVariant(team: TeamId, id: string, error: string | null): Promise<void> {
  await queryIn(team, `update "infill_variant" set "state" = 'waiting', "claimedAt" = null, "error" = $2 where "id" = $1 and "state" = 'making'`, [id, error]);
  await queryIn(
    team,
    `delete from "infill_variant" where "id" = $1 and "state" = 'waiting' and not exists (select 1 from "infill_run" where "state" in ('making', 'paused'))`,
    [id],
  );
}

export async function failVariant(team: TeamId, id: string, error: string): Promise<void> {
  await queryIn(team, `update "infill_variant" set "state" = 'failed', "error" = $2 where "id" = $1 and "state" = 'making'`, [id, error]);
}

export async function stopRun(team: TeamId, problem: string): Promise<void> {
  await queryIn(team, `update "infill_run" set "state" = 'paused', "problem" = $1 where "state" = 'making'`, [problem]);
}

/** Lines of `owner`'s own that wait on the same fish.audio key, which go first. */
export async function linesAhead(owner: string): Promise<number> {
  const [row] = await queryIn<{ count: number }>(
    ALL_TEAMS,
    `select count(*)::int as "count" from "regeneration_job"
      where "owner" = $1 and "provider" = 'fish' and "state" in ('pending', 'running')
        and not exists (select 1 from "regeneration_pause" p where p."teamId" = "regeneration_job"."teamId" and p."lang" = "regeneration_job"."lang")`,
    [owner],
  );
  return row.count;
}

export type ToEncode = {
  teamId: TeamId; profile: string; planId: string; file: string; takeVersion: number; cuts: number[];
  /** The pieces the take ships in today, in the profile. */
  sentences: Shipped[];
  /** Whether the take itself is still to be cut. */
  uncut: boolean;
  variants: { id: string; phrase: Phrase; masterSha256: string; lengthSec: number }[];
};

/** One take with approved variants to encode, passing over the plans in `failed`. */
export async function planToEncode(failed: Iterable<string>): Promise<ToEncode | null> {
  const [row] = await queryIn<ToEncode>(
    ALL_TEAMS,
    `select u.*, not exists (select 1 from "infill_pieces" c where c."planId" = u."planId"::bigint and c."profile" = u."profile") as "uncut",
            coalesce((select json_agg(json_build_object('encodedSha256', s."sha", 'bytes', s."bytes", 'lengthSec', s."length") order by s."at")
                        from "take_pieces" t, unnest(t."encodedSha256s", t."bytes", t."lengthsSec") with ordinality as s("sha", "bytes", "length", "at")
                       where t."source" = 'quests' and t."sha256" = u."sha256" and t."profile" = u."profile"), '[]') as "sentences"
       from (select p."teamId", f."profile", p."id"::text as "planId", p."file", p."takeVersion", p."cuts", p."sha256",
                    json_agg(json_build_object('id', v."id"::text, 'phrase', p."phrases" -> v."phrase",
                                               'masterSha256', v."masterSha256", 'lengthSec', v."lengthSec")) as "variants"
               from ${UNENCODED} and not (p."id" = any($1::bigint[]))
              group by p."id", f."profile" order by p."id" limit 1) u`,
    [[...failed]],
  );
  return row ?? null;
}

export async function savePieces({ teamId, planId, profile }: ToEncode, pieces: readonly Shipped[]): Promise<void> {
  await queryIn(
    teamId,
    `insert into "infill_pieces" ("planId", "profile", "encodedSha256s", "bytes", "lengthsSec") values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [planId, profile, pieces.map((each) => each.encodedSha256), pieces.map((each) => each.bytes), pieces.map((each) => each.lengthSec)],
  );
}

/** Why `plan` could not be encoded, or null once it was. */
export async function noteEncoding({ teamId, planId }: ToEncode, error: string | null): Promise<void> {
  await queryIn(teamId, `update "infill_plan" set "encodeError" = $2 where "id" = $1 and "encodeError" is distinct from $2`, [planId, error]);
}

export async function saveEncoding({ teamId, profile }: ToEncode, variantId: string, ogg: Shipped): Promise<void> {
  await queryIn(
    teamId,
    `insert into "infill_encoding" ("variantId", "profile", "encodedSha256", "bytes", "lengthSec") values ($1, $2, $3, $4, $5) on conflict do nothing`,
    [variantId, profile, ogg.encodedSha256, ogg.bytes, ogg.lengthSec],
  );
}

// The page's.

const VARIANT_COLUMNS = `v."id"::text as "id", v."phrase", v."race", v."class", v."state", v."flag", v."error", v."said"`;

/** Each of the files' variants on its live take, newest first. */
export async function variantsOf(files: readonly string[]): Promise<Map<string, InfillVariant[]>> {
  const rows = await readAs<InfillVariant & { file: string }>(
    BASE_LANG,
    `select p."file", ${VARIANT_COLUMNS} from "infill_variant" v join (select p."id", p."file" from ${LIVE_PLAN} where p."lang" = $1 and p."file" = any($2)) p
         on p."id" = v."planId" order by v."id" desc`,
    [BASE_LANG, files],
  );
  const byFile = new Map<string, InfillVariant[]>();
  for (const { file, ...variant } of rows) byFile.set(file, [...(byFile.get(file) ?? []), variant]);
  return byFile;
}

/** The files whose live take has a variant in `state`; "flagged" is made with a flag, null is any. */
export async function filesWith(state: InfillVariant["state"] | "flagged" | null): Promise<Set<string>> {
  const rows = await readAs<{ file: string }>(
    BASE_LANG,
    `select distinct p."file" from "infill_variant" v join (select p."id", p."file" from ${LIVE_PLAN} where p."lang" = $1) p on p."id" = v."planId"
      where ($2::text is null or v."state" = $2) and ($3::boolean is null or (v."flag" is not null) = $3)`,
    [BASE_LANG, state === "flagged" ? "made" : state, state === "flagged" ? true : state === "made" ? false : null],
  );
  return new Set(rows.map((row) => row.file));
}

/** A decision can be changed; an attempt never made cannot be decided. */
export async function decideVariant(id: string, approved: boolean, userId: string): Promise<InfillVariant | null> {
  const { rows } = await queryAs<InfillVariant>(
    BASE_LANG,
    `update "infill_variant" v set "state" = $2, "decidedBy" = $3, "decidedAt" = now()
      where v."id" = $1 and v."state" in ('made', 'approved', 'rejected') returning ${VARIANT_COLUMNS}`,
    [id, approved ? "approved" : "rejected", userId],
  );
  return rows[0] ?? null;
}

/** Approves every made variant that no check flagged, on live takes. Returns how many. */
export async function approveAll(userId: string): Promise<number> {
  const { rowCount } = await queryAs(
    BASE_LANG,
    `update "infill_variant" v set "state" = 'approved', "decidedBy" = $1, "decidedAt" = now()
      where v."state" = 'made' and v."flag" is null and exists (select 1 from ${LIVE_PLAN} where p."id" = v."planId")`,
    [userId],
  );
  return rowCount ?? 0;
}

/** Queues another attempt at one variant, whatever its state. Null for an unknown one. */
export async function remakeVariant(id: string, userId: string, credit: number | null): Promise<InfillVariant | "busy" | null> {
  return asTeamOf(BASE_LANG, async (client) => {
    const { rows: [run] } = await client.query<{ state: string }>(`select "state" from "infill_run" for update`);
    if (!run || run.state === "measuring") return "busy";
    const { rows: [old] } = await client.query<Wanted>(
      `select v."planId"::text as "planId", v."phrase", v."race", v."class" from "infill_variant" v
        where v."id" = $1 and exists (select 1 from ${LIVE_PLAN} where p."id" = v."planId")`,
      [id],
    );
    if (!old) return null;
    const { rows: [made] } = await client.query<InfillVariant>(
      `insert into "infill_variant" as v ("planId", "phrase", "race", "class", "createdBy") values ($1, $2, $3, $4, $5)
       on conflict do nothing returning ${VARIANT_COLUMNS}`,
      [old.planId, old.phrase, old.race, old.class, userId],
    );
    if (!made) return "busy";
    if (run.state === "ready") {
      await client.query(`update "infill_run" set "state" = 'making', "createdBy" = $1, "problem" = null, "creditAtStart" = $2`, [userId, credit]);
    }
    return made;
  });
}

/** What a variant's full line is put together from, or null before it is made. */
export async function madeVariant(id: string): Promise<{ file: string; takeVersion: number; phrase: Phrase; masterSha256: string } | null> {
  const [row] = await readAs<{ file: string; takeVersion: number; phrase: Phrase; masterSha256: string }>(
    BASE_LANG,
    `select p."file", p."takeVersion", p."phrases" -> v."phrase" as "phrase", v."masterSha256"
       from "infill_variant" v join "infill_plan" p on p."id" = v."planId" where v."id" = $1 and v."masterSha256" is not null`,
    [id],
  );
  return row ?? null;
}

const HEARD = /^\d{1,15}(,\d{1,15}){0,9}$/;

/** Null when `ids` names none of `file`'s variants. Any team's, as any team's pack may have played. */
export async function heardVariants(file: string, ids: unknown): Promise<HeardVariants | null> {
  if (typeof ids !== "string" || !HEARD.test(ids)) return null;
  const rows = await queryIn<Reader & { id: string }>(
    ALL_TEAMS,
    `select v."id"::text as "id", v."race", v."class" from "infill_variant" v join "infill_plan" p on p."id" = v."planId"
      where v."id" = any($1::bigint[]) and p."file" = $2 order by v."phrase"`,
    [ids.split(","), file],
  );
  if (rows.length === 0) return null;
  return { variants: rows.map((row) => row.id).join(","), saidFor: [...new Set(rows.map(readerName))].join(", ") };
}
