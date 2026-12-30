/**
 * Every SQL statement the regeneration queue needs, and nothing else.
 *
 * No ElevenLabs, no leadership, no timers: this module is the store, and it is the only one
 * that knows the column names. worker.ts decides what to do; this decides what is written.
 *
 * Rows are keyed on the file for the reason migration 0013 records - a job is one mp3, not
 * one line - and the exclusions that keep the queue honest live in the schema, not here.
 *
 * ONE QUEUE FOR BOTH SECTIONS. There is one ElevenLabs plan behind it, the panel shows what
 * everyone is spending, and two queues would need a scheduler between them to decide which
 * is allowed to run. The source rides on each job and decides which generator worker.ts
 * hands it to; it is also half the credit guard's key, because the two sides name files by
 * their own frozen rules and a collision would mean one section's job silently blocking the
 * other's - which reads as "nothing happened when I pressed Regenerate".
 *
 * THE LANGUAGE RIDES ON EACH JOB TOO, and is the guard's third term for the same reason: a
 * Portuguese take of a file is a different recording from the English one, and queueing both
 * is two jobs rather than a duplicate. It is what the generator is asked to speak in.
 *
 * AND THE TEAM. Batches, jobs and pauses belong to their language's team and take it from the
 * column default; a pause holds back only its team's work. The leader's claim, its lanes and the
 * panel run as ALL_TEAMS; settling a job runs as its team, in the transaction the worker opens.
 */
import { randomUUID } from "node:crypto";

import type { PoolClient } from "pg";

import { recordActivities, type ActivityEvent } from "@/lib/activity/store";
import { ALL_TEAMS, queryIn, withTeam } from "@/lib/db";
import { BASE_LANG, type Lang } from "@/lib/lang";
import type { Source } from "@/lib/sections";
import { asTeamOf, byTeam, everyTeamOf, queryAs, teamedLangs, type TeamId } from "@/lib/teams/store";
import { maxActiveFrom } from "./concurrency";
import type { QueueLine } from "./queue-line";
import type { Provider } from "./speakers/speaker";

export type JobState = "pending" | "running" | "done" | "failed" | "cancelled";


/**
 * One unit of work, in terms both sections can express.
 *
 * npcName and preview are denormalised from whatever corpus this came from, so that polling
 * every two seconds - and the worker itself - never need to load one. The places side has no
 * NPC and puts the zone's name there; what the column is for is a label the panel can show.
 */
export type QueueEntry = {
  lineId: string;
  file: string;
  npcName: string;
  preview: string;
  characters: number;
  /** The batch's provider when absent: only a voice pinned to fish.audio overrides it. */
  provider?: Provider;
};

/** A claimed job, with the batch's owner joined in so the take records who paid for it. */
export type QueueJob = {
  /** bigserial, which `pg` returns as a string. Kept as one so nothing rounds it. */
  id: string;
  /** The team whose queue it is in: what the worker runs it as. */
  teamId: TeamId;
  batchId: string;
  source: Source;
  lang: Lang;
  lineId: string;
  file: string;
  npcName: string;
  preview: string;
  characters: number;
  attempts: number;
  queuedAt: Date;
  createdBy: string | null;
  /** Fixed when the job was queued: the provider its estimate was shown for. */
  provider: Provider;
  /**
   * Whose queue the job is in: the batch's owner, copied onto the job when it was queued.
   * Unlike `createdBy` it survives the owner's account being deleted, which keeps their
   * remaining jobs together as one queue.
   */
  owner: string | null;
};

/**
 * One owner's work for one provider.
 *
 * The unit the worker sizes and cools down, because it is exactly one API key: every job is
 * spent from its owner's own key for the provider it was queued with. An owner with batches
 * on both providers has two lanes and still one queue.
 */
export type Lane = { owner: string | null; provider: Provider };

/** A lane as a map key. The empty string stands for jobs nobody owns any more. */
export function laneKey(lane: Lane): string {
  return `${lane.owner ?? ""}:${lane.provider}`;
}

export type QueueSnapshot = {
  /** Whether anything is pending or running, which is what drives the poll interval. */
  active: boolean;
  counts: Record<JobState, number>;
  /** Summed from what ElevenLabs charged, never from the estimate. */
  credits: number;
  /** Summed from what fish.audio jobs cost, in dollars; never added to `credits`. */
  costUsd: number;
  /** Takes neither provider priced, counted rather than assumed to be free. */
  unpriced: number;
  running: { source: Source; lang: Lang; lineId: string; npcName: string; preview: string }[];
  failures: { source: Source; lang: Lang; lineId: string; message: string }[];
  /**
   * The newest batch's own stop, or null when there is no batch at all.
   *
   * Scoped to that one batch while the counts above stay global, because "Stopped" and the
   * reason under it are claims about a particular batch: read from the whole window they
   * would put yesterday's stop reason on today's clean run.
   */
  latestBatch: { cancelled: number; stoppedBecause: string | null } | null;
  /**
   * The languages paused now, whoever paused them: a queue that has stopped moving should say
   * why, even to someone who cannot resume it. In a language narrowed to one team, that team's.
   */
  paused: { lang: Lang; pausedAt: string; by: string | null }[];
  /**
   * Whether any of the viewer's teams paused anything. Wider than `paused`, which a site owner's
   * pick narrows while the counts stay whole, so paused work never reads as regenerating.
   */
  pausedAnywhere: boolean;
  /**
   * Each owner's queue, in the order they drain: the first QUEUE_MAX_ACTIVE are active, the
   * rest wait. Ranked exactly as activeLanes ranks them, so the panel says what the worker does.
   */
  queues: QueueLine[];
  /**
   * Jobs that reached `done` after the cursor, for the page to adopt.
   *
   * Carries the source because two explorers poll the same queue, and each may only adopt
   * its own: a quests page told that '1411/razor-hill' is now at version 3 would look for a
   * line it does not have. The language for the same reason one level down: an English page
   * adopting a Portuguese version number would point its player at a take it cannot play.
   */
  finished: { id: string; source: Source; lang: Lang; lineId: string; file: string; version: number }[];
  /** Pass back as `since` on the next poll. */
  cursor: string;
  /**
   * The newest job the counts include that can no longer change, or null when there is none:
   * what the panel's X hands to dismissThrough.
   *
   * Not the cursor. The cursor skips cancelled jobs, which have no take to adopt, and stops
   * at a page boundary when a run finished more lines than one poll carries - so dismissing
   * through it left a stopped run's cancellations, or most of a long run, on screen.
   */
  through: string | null;
};

export const DEFAULT_LEASE_MS = 5 * 60_000;

/**
 * How long a *finished* batch stays in the snapshot after it drains.
 *
 * The panel has to keep saying "Finished" after the last job lands, so the window cannot be
 * "has unfinished work". A day is long enough that nobody loses a result they were watching
 * and short enough that the query stays small.
 *
 * It applies only to terminal rows. Pending and running jobs are counted however old they
 * are, because claimNext has no window: it will claim and pay for a job queued a week ago,
 * and a snapshot that could not see it would render no panel at all - no progress, no credit
 * total and, worst of all, no Stop button for a queue that is spending money.
 */
const WINDOW = "24 hours";

/** Batches older than this are deleted outright, jobs cascading with them. */
const RETENTION = "30 days";

/** How many finished jobs one poll carries. Enough that a tab which slept catches up fast. */
const FINISHED_PAGE = 500;

export async function createBatch(
  label: string,
  createdBy: string | null,
  source: Source,
  lang: Lang = BASE_LANG,
): Promise<string> {
  const { rows } = await queryAs<{ id: string }>(
    lang,
    `insert into "regeneration_batch" ("label", "createdBy", "source", "lang")
     values ($1, $2, $3, $4) returning "id"`,
    [label, createdBy, source, lang],
  );
  return rows[0].id;
}

/**
 * Add jobs, refusing any file already queued.
 *
 * ON CONFLICT against regeneration_job_one_per_lang_file, so two overlapping searches cannot
 * pay for the same mp3 in the same language twice. The count of refusals is returned rather than swallowed: "4,000
 * queued, 900 already queued" is the honest answer, and hiding it would make the panel's
 * totals disagree with what was asked for.
 */
export async function enqueue(
  batchId: string,
  jobs: QueueEntry[],
  source: Source,
  lang: Lang = BASE_LANG,
  provider: Provider = "elevenlabs",
): Promise<{ queued: number; skipped: number }> {
  if (jobs.length === 0) return { queued: 0, skipped: 0 };

  const { rowCount } = await asTeamOf(lang, async (client) => {
    // Old batches are pruned here rather than on a schedule, because this is the only path
    // that grows the table and there is no cron on the droplet. A team prunes its own.
    await client.query(
      `delete from "regeneration_batch" where "createdAt" < now() - interval '${RETENTION}'`,
    );

    return client.query(
      `insert into "regeneration_job"
         ("batchId", "source", "lang", "provider", "owner", "lineId", "file", "npcName", "preview", "characters")
       select $1, $2, $8, "provider",
              (select "createdBy" from "regeneration_batch" where "id" = $1),
              "lineId", "file", "npcName", "preview", "characters"
         from unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $9::text[])
           as job ("lineId", "file", "npcName", "preview", "characters", "provider")
       on conflict ("teamId", "source", "lang", "file") where "state" in ('pending', 'running') do nothing`,
      [
        batchId,
        source,
        jobs.map((job) => job.lineId),
        jobs.map((job) => job.file),
        jobs.map((job) => job.npcName),
        jobs.map((job) => job.preview),
        jobs.map((job) => job.characters),
        lang,
        jobs.map((job) => job.provider ?? provider),
      ],
    );
  });

  const queued = rowCount ?? 0;
  return { queued, skipped: jobs.length - queued };
}

/** Whether the acting team has a job for `file` that has not ended. */
export async function isQueued(source: Source, lang: Lang, file: string): Promise<boolean> {
  const { rowCount } = await asTeamOf(lang, (client) =>
    client.query(
      `select 1 from "regeneration_job"
        where "source" = $1 and "lang" = $2 and "file" = $3 and "state" in ('pending', 'running')`,
      [source, lang, file],
    ),
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Both columns are required of either table, so the row comparison under `not in` never meets
 * a null.
 */
const UNPAUSED = `("teamId", "lang") not in (select "teamId", "lang" from "regeneration_pause")`;

/**
 * The lanes of the queues allowed to drain now: the first `max` owners, ranked by their oldest
 * unfinished job.
 *
 * Derived from the rows rather than stored, so it needs no upkeep and survives a deploy or a
 * leader handover as it stands. It is sticky by construction: while an owner has any
 * unfinished job, their oldest one is older than anything queued after them, so a queue that
 * started keeps its place until its older work is done. A job backing off after a 429 is still
 * pending, so it keeps its owner's place too.
 *
 * Work in a paused language is left out of the ranking, so a paused queue gives its place to
 * the next one instead of holding a slot it will not use, and takes it back on Resume if its
 * oldest job is still older than everyone else's.
 */
export async function activeLanes(max: number): Promise<Lane[]> {
  // One grouped pass over the lane index rather than a self-join on the owner: the join had
  // to match a null owner to a null owner with `is not distinct from`, which no index serves.
  // Each lane carries its owner's oldest job as `first`, and dense_rank over it gives both
  // lanes of one owner the same place, so `rank <= $1` keeps the first `max` owners whole.
  return queryIn<Lane>(
    ALL_TEAMS,
    `with lanes as (
       select "owner", "provider", min(min("id")) over (partition by "owner") as first
         from "regeneration_job"
        where "state" in ('pending', 'running')
          and ${UNPAUSED}
        group by "owner", "provider"
     ),
     ranked as (
       select "owner", "provider", first, dense_rank() over (order by first) as rank
         from lanes
     )
     select "owner", "provider" from ranked
      where rank <= $1
      order by first, "provider"`,
    [max],
  );
}

/**
 * Take the next due job, or null. Within one lane when given one.
 *
 * One statement, because dequeuing and reclaiming an abandoned job are the same operation
 * seen from two sides. SKIP LOCKED is not strictly required under a single leader, but it
 * costs nothing and it is what keeps this correct during the seconds when a heartbeat has
 * stood one process down and another has not yet stood up.
 *
 * The lane is optional so that "anything due" stays expressible; the worker always passes one.
 *
 * Nothing in a paused language is due, an expired lease included: reclaiming one is a fresh
 * attempt, and a fresh attempt is the spending the pause was pressed to hold back.
 *
 * A negative `leaseMs` is how the tests produce an already-expired lease.
 */
export async function claimNext(
  leaseMs: number = DEFAULT_LEASE_MS,
  lane?: Lane,
): Promise<QueueJob | null> {
  // Spelled out per case rather than `"owner" is not distinct from $2`, which reads the same
  // but cannot use regeneration_job_lane: Postgres only matches an index on `=` or `is null`,
  // and would walk the primary key filtering every row instead.
  let inLane = "";
  const params: unknown[] = [leaseMs / 1000];
  if (lane && lane.owner === null) {
    inLane = `and "owner" is null and "provider" = $2`;
    params.push(lane.provider);
  } else if (lane) {
    inLane = `and "owner" = $2 and "provider" = $3`;
    params.push(lane.owner, lane.provider);
  }
  // As ALL_TEAMS: the leader claims from every team's queue.
  const rows = await queryIn<QueueJob>(
    ALL_TEAMS,
    `update "regeneration_job" as j set
        "state"      = 'running',
        "attempts"   = j."attempts" + 1,
        "leaseUntil" = now() + make_interval(secs => $1),
        "startedAt"  = coalesce(j."startedAt", now())
      where j."id" = (
        select "id" from "regeneration_job"
         where (("state" = 'pending' and "notBefore" <= now())
            or ("state" = 'running' and "leaseUntil" < now()))
           and ${UNPAUSED}
           ${inLane}
         order by "id"
         for update skip locked
         limit 1
      )
      returning j."id"::text,
                j."teamId",
                j."batchId", j."source", j."lang", j."lineId", j."file", j."npcName",
                j."preview", j."characters", j."attempts", j."queuedAt", j."provider", j."owner",
                (select b."createdBy" from "regeneration_batch" b where b."id" = j."batchId")
                  as "createdBy"`,
    params,
  );
  return rows[0] ?? null;
}

/** The transaction the worker opened as the job's team: settling a job runs on it. */
type Queryable = Pick<PoolClient, "query">;

export async function finishJob(
  id: string,
  result: { version: number; credits: number | null; costUsd?: number | null },
  client: Queryable,
): Promise<void> {
  await client.query(
    `update "regeneration_job"
        set "state" = 'done', "version" = $2, "credits" = $3, "costUsd" = $4,
            "finishedAt" = now(), "leaseUntil" = null
      where "id" = $1`,
    [id, result.version, result.credits, result.costUsd ?? null],
  );
}

export async function failJob(
  id: string,
  failure: { kind: string; message: string },
  client: Queryable,
): Promise<void> {
  await client.query(
    `update "regeneration_job"
        set "state" = 'failed', "errorKind" = $2, "error" = $3,
            "finishedAt" = now(), "leaseUntil" = null
      where "id" = $1`,
    [id, failure.kind, failure.message],
  );
}

/** Put a job back, due after `delayMs`. Used only to back off a rate limit. */
export async function retryJob(id: string, delayMs: number, client: Queryable): Promise<void> {
  await client.query(
    `update "regeneration_job"
        set "state" = 'pending', "notBefore" = now() + make_interval(secs => $2),
            "leaseUntil" = null
      where "id" = $1`,
    [id, delayMs / 1000],
  );
}

/**
 * Cancel everything still waiting, optionally within one batch or some languages.
 *
 * Running jobs are untouched: the characters are already at ElevenLabs and will be billed,
 * so discarding the audio would pay for nothing. Returns how many were cancelled.
 *
 * `langs` is what the person pressing Stop may regenerate in: a Portuguese translator stops
 * the Portuguese queue and cannot stop anybody's English. Absent means every language,
 * which is the worker stopping a batch of its own.
 *
 * `by` is who pressed Stop, for the activity log; null when the worker stopped a batch
 * itself.
 *
 * `everyTeam` is a site owner's Stop: it reaches every team of the languages, not only the
 * team acting in each, and a batch by id in whichever team it belongs to.
 */
export async function cancelPending(
  because: string,
  scope: { batchId?: string; langs?: readonly Lang[]; by?: string | null; everyTeam?: boolean } = {},
): Promise<number> {
  const batchId = scope.batchId ?? null;
  // Every language means every language some team voices: nothing is queued in any other. The
  // worker's own Stop acts as no team, so it reaches every team of them.
  const langs = scope.langs ?? (await teamedLangs());
  const teams = scope.everyTeam || !scope.langs ? await everyTeamWith(langs, batchId) : await byTeam(langs);

  let cancelled = 0;
  const stopped: StoppedBatch[] = [];
  // One team at a time, each as itself: a Stop across languages is several teams' queues.
  for (const [team, langs] of teams) {
    await withTeam(team, async (client) => {
      const { rowCount } = await client.query(
        `update "regeneration_job" set "state" = 'cancelled', "finishedAt" = now()
          where "state" = 'pending'
            and ($1::uuid is null or "batchId" = $1)
            and "lang" = any($2)`,
        [batchId, langs],
      );
      cancelled += rowCount ?? 0;

      // Only batches that actually lost work are stamped. Stamping every unstopped batch would
      // put "Stopped by an admin" on ones that had already finished cleanly, and the panel reads
      // the most recent reason it can find.
      const { rows } = await client.query<Omit<StoppedBatch, "team">>(
        `update "regeneration_batch" as b
            set "stoppedAt" = now(), "stoppedBecause" = $1
          where b."stoppedAt" is null
            and ($2::uuid is null or b."id" = $2)
            and b."lang" = any($3)
            and exists (select 1 from "regeneration_job" j
                         where j."batchId" = b."id" and j."state" = 'cancelled')
          returning b."id", b."label", b."source", b."lang",
                    (select count(*)::int from "regeneration_job" j
                      where j."batchId" = b."id" and j."state" = 'cancelled') as "cancelled"`,
        [because, batchId, langs],
      );
      stopped.push(...rows.map((row) => ({ ...row, team })));
    });
  }
  await recordActivities(stopEvents(stopped, because, scope.by ?? null));

  return cancelled;
}

/** everyTeamOf(langs), cut to the batch's own team when a batch is named. */
async function everyTeamWith(langs: readonly Lang[], batchId: string | null): Promise<Map<TeamId, Lang[]>> {
  const teams = await everyTeamOf(langs);
  if (!batchId) return teams;
  // As ALL_TEAMS: the batch may belong to a team other than the one the caller acts as.
  const [batch] = await queryIn<{ teamId: TeamId }>(
    ALL_TEAMS,
    `select "teamId" from "regeneration_batch" where "id" = $1`,
    [batchId],
  );
  const own = batch && teams.get(batch.teamId);
  return own ? new Map([[batch.teamId, own]]) : new Map();
}

type StoppedBatch = { id: string; label: string; source: Source; lang: Lang; cancelled: number; team: TeamId };

/**
 * The log rows for one Stop. One press stops every batch with work waiting, and a batch
 * per Regenerate click is a batch of one or two lines, so one press was a screenful of
 * "stopped a batch" rows. Several batches in a language are one "queue.stopped" row, with
 * each batch's row carrying its group id for the page to fold, as cleared marks are
 * (migration 0057). One statement, so a group row never lands without its batches.
 *
 * Each row is filed under the team whose batch it stopped, and groups never span teams: a site
 * owner's Stop reaches teams other than the one they act as, and each team's log is its own.
 */
function stopEvents(stopped: StoppedBatch[], reason: string, actorId: string | null): ActivityEvent[] {
  const byTeamLang = new Map<string, StoppedBatch[]>();
  for (const batch of stopped) {
    const key = `${batch.team}:${batch.lang}`;
    const batches = byTeamLang.get(key);
    if (batches) batches.push(batch);
    else byTeamLang.set(key, [batch]);
  }

  return [...byTeamLang.values()].flatMap((batches) => {
    const { lang, team } = batches[0];
    const groupId = batches.length > 1 ? randomUUID() : null;
    const sources = new Set(batches.map((batch) => batch.source));
    const group: ActivityEvent[] = groupId
      ? [
          {
            kind: "queue.stopped",
            lang,
            team,
            // A press can stop quests and places batches alike; the row then names neither.
            source: sources.size === 1 ? batches[0].source : null,
            actorId,
            detail: {
              groupId,
              batches: batches.length,
              cancelled: batches.reduce((sum, batch) => sum + batch.cancelled, 0),
              reason,
            },
          },
        ]
      : [];
    return [
      ...group,
      ...batches.map(
        (batch): ActivityEvent => ({
          kind: "batch.stopped",
          lang,
          team,
          source: batch.source,
          subject: batch.id,
          actorId,
          detail: {
            batchId: batch.id,
            label: batch.label,
            reason,
            cancelled: batch.cancelled,
            ...(groupId ? { groupId } : {}),
          },
        }),
      ),
    ];
  });
}

/**
 * Stop claiming work in these languages until they are resumed.
 *
 * Jobs already running finish, as they do on Stop: their characters are at the provider and
 * billed either way. Pending work stays pending, and keeps its files under the credit guard.
 *
 * Answers with the languages this call paused, leaving out any already paused, so the
 * activity log records one pause per press that changed something rather than one per click.
 */
export async function pauseQueue(langs: readonly Lang[], by: string | null): Promise<Lang[]> {
  const paused = await eachTeam(langs, (client, own) =>
    client.query<{ lang: Lang }>(
      `insert into "regeneration_pause" ("lang", "pausedBy")
       select unnest($1::text[]), $2
       on conflict ("teamId", "lang") do nothing
       returning "lang"`,
      [own, by],
    ),
  );
  await recordActivities(
    paused.map((lang) => ({ kind: "queue.paused" as const, lang, actorId: by, detail: {} })),
  );
  return paused;
}

/** Lift the pause on these languages. Answers with the ones that were paused. */
export async function resumeQueue(langs: readonly Lang[], by: string | null): Promise<Lang[]> {
  const resumed = await eachTeam(langs, (client, own) =>
    client.query<{ lang: Lang }>(
      `delete from "regeneration_pause" where "lang" = any($1::text[]) returning "lang"`,
      [own],
    ),
  );
  await recordActivities(
    resumed.map((lang) => ({ kind: "queue.resumed" as const, lang, actorId: by, detail: {} })),
  );
  return resumed;
}

/**
 * `statement` once per team owning some of `langs`, as that team, with its languages; the
 * languages it answers, in the order they were asked. A language nobody owns has no queue,
 * so it is skipped.
 */
async function eachTeam(
  langs: readonly Lang[],
  statement: (client: PoolClient, own: Lang[]) => Promise<{ rows: { lang: Lang }[] }>,
): Promise<Lang[]> {
  const answered = new Set<Lang>();
  for (const [team, own] of await byTeam(langs)) {
    const { rows } = await withTeam(team, (client) => statement(client, own));
    for (const row of rows) answered.add(row.lang);
  }
  return langs.filter((lang) => answered.has(lang));
}

/**
 * Whether this batch has been stopped.
 *
 * Asked by the worker before it hands a failed job back to the queue: a job put back to
 * `pending` after Stop ran would be claimed and paid for later, which is not what the person
 * who pressed it asked for.
 */
export async function batchStopped(batchId: string, client: Queryable): Promise<boolean> {
  const { rows } = await client.query<{ stopped: boolean }>(
    `select "stoppedAt" is not null as stopped from "regeneration_batch" where "id" = $1`,
    [batchId],
  );
  return rows[0]?.stopped === true;
}

type JobAggregateRow = {
  pending: string;
  runningCount: string;
  done: string;
  failed: string;
  cancelled: string;
  credits: string;
  costUsd: string;
  unpriced: string;
  running: { source: Source; lang: Lang; lineId: string; npcName: string; preview: string }[];
  failures: { source: Source; lang: Lang; lineId: string; message: string }[];
  queues: {
    owner: string | null;
    name: string;
    pending: number;
    running: number;
    /** Null when everything the owner has left is in a paused language. */
    rank: number | null;
  }[];
  paused: { lang: Lang; pausedAt: string; by: string | null }[];
  pausedAnywhere: boolean;
  finished: { id: string; source: Source; lang: Lang; lineId: string; file: string; version: number }[];
  cursor: string | null;
  through: string | null;
};

/**
 * The whole queue as the panel needs it.
 *
 * Scoped to the last day rather than to one batch, and to the viewer's teams (`only`): a batch a
 * teammate started belongs on screen, and another team's is none of the viewer's business.
 *
 * One query against `regeneration_job` plus one against `regeneration_batch`, not seven: every
 * poll opens this many pooled connections, and with a leader and up to a dozen jobs already
 * holding their own, a poll that took one each was the tightest budget in the system. The job
 * query folds five aggregates and three ordered sub-lists into CTEs, with `json_agg` carrying
 * each list out as one column instead of one query per list - Postgres already builds those
 * lists in memory to answer the count, so asking it to hand them back costs nothing extra.
 */
/**
 * Wave away everything finished up to this job.
 *
 * Takes the id rather than reading the maximum itself, so what is dismissed is what the panel
 * was showing when the X was pressed. A job that finished in between stays news.
 *
 * Each team keeps its own mark. A panel is cut at the latest mark of the teams it shows, so a
 * site admin's, which shows every team, loses the news to any team's dismissal, except the
 * finished lines of a language narrowed to one team, which that team's own mark cuts.
 */
export async function dismissThrough(jobId: string, userId: string | null, lang: Lang): Promise<void> {
  await queryAs(
    lang,
    `insert into "queue_dismissal" ("throughJobId", "dismissedBy")
     values ($1, $2)
     on conflict ("teamId") do update
        set "throughJobId" = greatest("queue_dismissal"."throughJobId", excluded."throughJobId"),
            "dismissedAt" = now(),
            "dismissedBy" = excluded."dismissedBy"`,
    [jobId, userId],
  );
}

function highest(ids: (string | null)[]): string {
  return ids.reduce<string>((top, id) => (id !== null && BigInt(id) > BigInt(top) ? id : top), "0");
}

export async function snapshot(
  since: string | null,
  options: {
    viewerId?: string | null;
    maxActive?: number;
    linesOf?: string;
    teams?: ReadonlyMap<Lang, TeamId>;
    /** The only teams whose work is shown at all; every team's when unset. */
    only?: readonly TeamId[];
  } = {},
): Promise<QueueSnapshot> {
  const maxActive = options.maxActive ?? maxActiveFrom(process.env.QUEUE_MAX_ACTIVE);
  const viewerId = options.viewerId ?? null;
  // Whose running lines and failures to list: one owner's, or everybody's when unset. The
  // counts and the per-person queues cover all of `only` either way, so a waiting batch still
  // says what it is waiting behind - only what is being said, and why it failed, is private.
  const linesOf = options.linesOf ?? null;
  // The team whose finished lines and pauses to list, per language; a language not named keeps
  // every team's. A team's finished lines are its own work, as its pauses are, and only
  // its own dismissal hides them. Both "teamId" columns are not null, so the match is exact.
  const teams = JSON.stringify(Object.fromEntries(options.teams ?? []));
  const only = options.only ? [...options.only] : null;
  const visible = (column = `"teamId"`, param = "$4") =>
    `(${param}::uuid[] is null or ${column} = any(${param}::uuid[]))`;
  // Live work first, then whatever finished recently: the two halves of what the panel is
  // for. Never just the age, for the reason WINDOW records.
  //
  // Terminal rows are also cut off at the dismissal watermark, which rides along as a CTE
  // rather than a second round trip: a poll costs two pooled queries and the test that pins
  // that is protecting the pool, not tidiness. Pending and running work is never cut off - a
  // queue still spending money must keep its panel and its Stop button, and dismissing
  // yesterday's run cannot be allowed to hide today's.
  const window =
    `("state" in ('pending', 'running') or ("queuedAt" > now() - interval '${WINDOW}' ` +
    `and "id" > (select through from dismissal)))`;

  // As ALL_TEAMS, because the ranking spans every team; everything else reads `jobs`, the
  // viewer's teams' rows, so a CTE added later cannot show another team's work by forgetting to.
  const [[row], [latestBatch]] = await Promise.all([
    queryIn<JobAggregateRow>(
      ALL_TEAMS,
      `with dismissal as (
         select coalesce((select max("throughJobId") from "queue_dismissal" where ${visible()}), 0) as through
       ),
       jobs as not materialized (
         select * from "regeneration_job" where ${visible()}
       ),
       job_counts as (
         select
           count(*) filter (where "state" = 'pending')::text as pending,
           count(*) filter (where "state" = 'running')::text as "runningCount",
           count(*) filter (where "state" = 'done')::text as done,
           count(*) filter (where "state" = 'failed')::text as failed,
           count(*) filter (where "state" = 'cancelled')::text as cancelled,
           coalesce(sum("credits"), 0)::text as credits,
           coalesce(sum("costUsd"), 0)::text as "costUsd",
           count(*) filter (where "state" = 'done' and "credits" is null and "costUsd" is null)::text
             as unpriced
         from jobs
         where ${window}
       ),
       running_jobs as (
         select "source", "lang", "lineId", "npcName", "preview" from jobs
          where "state" = 'running' and ($2::text is null or "owner" = $2)
          order by "id" limit 20
       ),
       recent_failures as (
         select "source", "lang", "lineId", "error" as message from jobs
          where "state" = 'failed' and ${window} and ($2::text is null or "owner" = $2)
          order by "id" desc limit 20
       ),
       finished_page as (
         select "id"::text as "id", "source", "lang", "lineId", "file", "version" from jobs
          where "state" = 'done' and "version" is not null
            and (not ($3::jsonb ? "lang")
                 or ("teamId" = ($3::jsonb ->> "lang")::uuid
                     -- A team's own mark is 0 until it first dismisses, so the window bounds it,
                     -- from when the job finished: one held by a long pause is still news.
                     and coalesce("finishedAt", "queuedAt") > now() - interval '${WINDOW}'))
            and "id" > greatest(
                  coalesce($1::bigint, 0),
                  case when $3::jsonb ? "lang"
                       then coalesce((select d."throughJobId" from "queue_dismissal" d
                                       where d."teamId" = ($3::jsonb ->> "lang")::uuid), 0)
                       else (select through from dismissal) end)
          -- The table's id, not the text alias above: as text, 1000 sorts before 999.
          order by jobs."id" limit ${FINISHED_PAGE}
       ),
       terminal as (
         select max("id")::text as max from jobs
          where "state" in ('done', 'failed') and "id" > (select through from dismissal)
       ),
       queue_owners as (
         -- Ranked by the oldest job the worker may claim, as activeLanes ranks them, so a
         -- queue whose work is all paused has no place rather than one it is not using. Ranked
         -- over every team, which share the worker, so a waiting queue's place is its real one;
         -- paused when none of the work the viewer sees may move.
         select "owner",
                min("id") filter (where ${UNPAUSED}) as first,
                bool_or(${UNPAUSED} and ${visible()}) as live,
                count(*) filter (where "state" = 'pending' and ${visible()})::int as pending,
                count(*) filter (where "state" = 'running' and ${visible()})::int as running
           from "regeneration_job"
          where "state" in ('pending', 'running')
          group by "owner"
       ),
       ranked_queues as (
         select q."owner", coalesce(u."name", 'Deleted account') as name, q.pending, q.running,
                case when q.live
                     then (row_number() over (order by q.first nulls last) - 1)::int end as rank
           from queue_owners q
           left join "user" u on u."id" = q."owner"
       ),
       pauses as (
         select p."lang", p."pausedAt", u."name" as by from "regeneration_pause" p
           left join "user" u on u."id" = p."pausedBy"
          where (not ($3::jsonb ? p."lang") or p."teamId" = ($3::jsonb ->> p."lang")::uuid)
            and ${visible('p."teamId"')}
       ),
       shown as (
         select max("id")::text as max from jobs
          where "state" in ('done', 'failed', 'cancelled') and ${window}
       )
       select
         jc.*,
         coalesce((select json_agg(r) from running_jobs r), '[]') as running,
         coalesce((select json_agg(f) from recent_failures f), '[]') as failures,
         coalesce((select json_agg(p order by p."id"::bigint) from finished_page p), '[]') as finished,
         coalesce((select json_agg(r order by r.rank nulls last, r.name)
                     from ranked_queues r where r.pending + r.running > 0), '[]')
           as queues,
         coalesce((select json_agg(p order by p."lang") from pauses p), '[]') as paused,
         exists (select 1 from "regeneration_pause" where ${visible()}) as "pausedAnywhere",
         (select max from terminal) as cursor,
         (select max from shown) as through
       from job_counts jc`,
      [since, linesOf, teams, only],
    ),
    queryIn<{ stoppedBecause: string | null; cancelled: string }>(
      ALL_TEAMS,
      `select b."stoppedBecause",
              (select count(*)::text from "regeneration_job" j
                where j."batchId" = b."id" and j."state" = 'cancelled') as cancelled
         from "regeneration_batch" b
        where ${visible('b."teamId"', "$1")}
        order by b."createdAt" desc limit 1`,
      [only],
    ),
  ]);

  const finished = row.finished;

  return {
    active: Number(row.pending) + Number(row.runningCount) > 0,
    counts: {
      pending: Number(row.pending),
      running: Number(row.runningCount),
      done: Number(row.done),
      failed: Number(row.failed),
      cancelled: Number(row.cancelled),
    },
    credits: Number(row.credits),
    costUsd: Number(row.costUsd),
    unpriced: Number(row.unpriced),
    running: row.running,
    failures: row.failures,
    latestBatch: latestBatch
      ? {
          cancelled: Number(latestBatch.cancelled),
          stoppedBecause: latestBatch.stoppedBecause,
        }
      : null,
    paused: row.paused,
    pausedAnywhere: row.pausedAnywhere,
    queues: row.queues.map((queue) => ({
      owner: queue.owner,
      name: queue.name,
      pending: queue.pending,
      running: queue.running,
      status: queue.rank === null ? "paused" : queue.rank < maxActive ? "active" : "waiting",
      ahead: queue.rank === null || queue.rank < maxActive ? 0 : queue.rank,
      mine: viewerId !== null && queue.owner === viewerId,
    })),
    finished,
    // Normally the high-water mark of *all* terminal jobs, not just the page returned, so a
    // cursor never sticks behind a job that failed rather than finished. But a full page
    // means there are more done jobs than fit, and taking the global maximum then would skip
    // every one after it - lines the page would never learn had been regenerated. A full page
    // therefore ends at its own last row, and the next poll picks up from there. A short page
    // still passes its own rows: a team's mark can trail the global one, which bounds `terminal`,
    // and the next poll would hand them over again.
    cursor:
      finished.length === FINISHED_PAGE
        ? finished[finished.length - 1].id
        : highest([row.cursor, finished.at(-1)?.id ?? null, since]),
    through: row.through,
  };
}
