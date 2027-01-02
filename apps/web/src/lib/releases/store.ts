/**
 * At most one run is active site-wide: the unique index holds across teams that cannot see each
 * other's rows. A press while one is active waits `queued`, and settling a run starts the oldest
 * queued one (claimNext, then launch.ts), so two runs never write the channel's indexes at once.
 */
import "server-only";

import type { PoolClient } from "pg";

import { ALL_TEAMS, withTeam } from "@/lib/db";
import { recordActivity } from "@/lib/activity/store";
import type { Lang } from "@/lib/lang";
import { settleDeletion } from "@/lib/teams/delete";
import { readAs, teamOf } from "@/lib/teams/store";
import { isUuid } from "@/lib/uuid";

import type { PackRelease, PackVersions } from "@/lib/reports/context";

import { isSettled, RELEASE_SECTIONS, type ReleaseBump, type ReleaseKind, type ReleaseSection, type ReleaseState } from "./sections";

/**
 * What a staged release put on the channel without listing it, as publish.mjs returns it
 * (`publish({ stage: true })`): its version, and by folder each index entry and the live rev it
 * was staged over.
 */
export type StagedRelease = {
  version: string | null;
  notes?: string | null;
  /** The Preview channel lists it, which its promotion and withdrawal undo. */
  preview?: boolean;
  packs: Record<string, Record<string, unknown> & { rev: string; baseRev: string | null }>;
  languages: Record<string, unknown>;
};

/** The takes a staged release's pack was built from, by file (scripts/audio/sounds.mjs SPOKEN_SELECTED_TAKES). */
export type SelectedTakes = Record<string, { version: number; sha256: string | null }>;

export type ReleaseRun = {
  id: string;
  kind: ReleaseKind;
  teamId: string;
  /** The team's slug, which names it to the release job. */
  teamSlug: string;
  section: ReleaseSection;
  lang: Lang;
  state: ReleaseState;
  /** What the press asked for, which a queued run needs when it starts; null before runs kept it. */
  bump: ReleaseBump | null;
  /** A release that uploads but lists nothing, for a site owner to review. */
  stage: boolean;
  /** A staged release the Preview channel lists while it waits. */
  preview: boolean;
  /** What the release tells players, markdown; null when the press wrote none. */
  notes: string | null;
  /** A staged release's entries once it reaches review, and a promote run's copy of them. */
  staged: StagedRelease | null;
  /** The staged run a promote lists, or a withdraw takes off the Preview channel. */
  promotes: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewNote: string | null;
  githubRunId: number | null;
  githubUrl: string | null;
  step: string | null;
  error: string | null;
  version: string | null;
  requestedBy: string | null;
  createdAt: Date;
  /** When it became `dispatching`, which a queued run does after its press; null before runs kept it. */
  startedAt: Date | null;
  finishedAt: Date | null;
};

export class ReleaseBusyError extends Error {
  constructor(readonly active: { section: string; lang: Lang }) {
    super(`a release is already running: ${active.section} in ${active.lang}`);
  }
}

/** No run by the id: never one, or one whose team was deleted as another worker settled it. */
export class RunGoneError extends Error {
  constructor(id: string) {
    super(`no release run ${id}`);
  }
}

export const COLUMNS = `"id", "kind", "teamId", (select t."slug" from "team" t where t."id" = "release_run"."teamId") as "teamSlug",
                 "section", "lang", "state", "bump", "stage", "preview", "notes", "staged", "promotes", "reviewedBy", "reviewedAt", "reviewNote",
                 "githubRunId"::float8 as "githubRunId", "githubUrl",
                 "step", "error", "version", "requestedBy", "createdAt", "startedAt", "finishedAt"`;
const ACTIVE = `"state" in ('dispatching', 'running')`;
/** The order queued runs start in, which the review page's count of runs ahead has to match. */
export const QUEUE_ORDER = `"createdAt", "id"`;
const UNIQUE_VIOLATION = "23505";

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === UNIQUE_VIOLATION;

export async function activeRun(): Promise<ReleaseRun | null> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<ReleaseRun>(`select ${COLUMNS} from "release_run" where ${ACTIVE}`);
    return rows[0] ?? null;
  });
}

/**
 * The active run; else, when none is, "queued" if a run waits to start, and null if none does.
 * One query, as the tick asks it every few seconds and nothing is running most of the time.
 */
export async function activeOrQueued(): Promise<ReleaseRun | "queued" | null> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<ReleaseRun>(
      `select ${COLUMNS} from "release_run" where ${ACTIVE} or "state" = 'queued'
        order by "state" = 'queued', ${QUEUE_ORDER} limit 1`,
    );
    const run = rows[0];
    return run ? (run.state === "queued" ? "queued" : run) : null;
  });
}

/** Any team's run, for a caller that checks who may see it. */
export async function runById(id: string): Promise<ReleaseRun | null> {
  if (!isUuid(id)) return null;
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<ReleaseRun>(`select ${COLUMNS} from "release_run" where "id" = $1`, [id]);
    return rows[0] ?? null;
  });
}

export type NewRun = {
  kind?: ReleaseKind;
  teamId: string;
  section: string;
  lang: Lang;
  requestedBy: string | null;
  bump?: ReleaseBump | null;
  stage?: boolean;
  preview?: boolean;
  notes?: string | null;
  staged?: ReleaseRun["staged"];
  promotes?: string | null;
  /** Whether it may wait for another run; without, a press while one is active is refused. */
  queue?: boolean;
};

/**
 * A run of any kind, on `client` (as ALL_TEAMS): `dispatching` when nothing is active or waiting,
 * else `queued`, so the queue keeps press order. Without `queue`, a busy lock is ReleaseBusyError.
 */
export async function insertRun(client: PoolClient, run: NewRun): Promise<ReleaseRun> {
  const insert = (state: ReleaseState) =>
    client.query<ReleaseRun>(
      `insert into "release_run" ("kind", "teamId", "section", "lang", "state", "requestedBy", "bump", "stage", "staged", "promotes", "notes", "preview", "startedAt")
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, case when $5 = 'dispatching' then now() end) returning ${COLUMNS}`,
      [run.kind ?? "release", run.teamId, run.section, run.lang, state, run.requestedBy, run.bump ?? null,
       run.stage ?? false, run.staged ? JSON.stringify(run.staged) : null, run.promotes ?? null, run.notes ?? null, run.preview ?? false],
    );
  const queue = run.queue ?? true;
  const { rowCount: waiting } = queue
    ? await client.query(`select 1 from "release_run" where "state" = 'queued' limit 1`)
    : { rowCount: 0 };
  if (waiting) return (await insert("queued")).rows[0];
  await client.query("savepoint press");
  try {
    return (await insert("dispatching")).rows[0];
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    await client.query("rollback to savepoint press");
    if (queue) return (await insert("queued")).rows[0];
    const { rows } = await client.query<{ section: string; lang: Lang }>(`select "section", "lang" from "release_run" where ${ACTIVE}`);
    // The active run settled between the insert and the read: one more try.
    if (!rows[0]) return (await insert("dispatching")).rows[0];
    throw new ReleaseBusyError(rows[0]);
  }
}

/** A press of Release, under the team the acting person works on `lang` in. */
export async function startRun(
  section: string,
  lang: Lang,
  userId: string,
  {
    bump = "patch",
    stage = false,
    preview = false,
    queue = true,
    notes = null,
  }: { bump?: ReleaseBump; stage?: boolean; preview?: boolean; queue?: boolean; notes?: string | null } = {},
): Promise<ReleaseRun> {
  const teamId = await teamOf(lang);
  return withTeam(ALL_TEAMS, async (client) => {
    const run = await insertRun(client, { teamId, section, lang, requestedBy: userId, bump, stage, preview, queue, notes });
    await recordActivity({ kind: "release.started", lang, actorId: userId, detail: { section }, team: teamId }, client);
    return run;
  });
}

/**
 * The oldest queued run, now `dispatching`, when nothing is active; null otherwise. Two workers
 * asking at once start one: the second waits on the row's lock, then finds it no longer queued,
 * and the one-active index stops any second start. Never a younger run past a locked oldest one.
 */
export async function claimNext(): Promise<ReleaseRun | null> {
  try {
    return await withTeam(ALL_TEAMS, async (client) => {
      const { rowCount: busy } = await client.query(`select 1 from "release_run" where ${ACTIVE}`);
      if (busy) return null;
      const { rows } = await client.query<ReleaseRun>(
        `update "release_run" set "state" = 'dispatching', "startedAt" = now()
          where "id" = (select "id" from "release_run" where "state" = 'queued'
                         order by ${QUEUE_ORDER} limit 1 for update)
          returning ${COLUMNS}`,
      );
      return rows[0] ?? null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

/** Cancels a run still waiting its turn; null when it is not queued any more. */
export async function cancelQueued(id: string): Promise<ReleaseRun | null> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<ReleaseRun>(
      `update "release_run" set "state" = 'failed', "error" = 'Cancelled', "finishedAt" = now()
        where "id" = $1 and "state" = 'queued' returning ${COLUMNS}`,
      [id],
    );
    const run = rows[0];
    if (run) await SETTLE[run.kind](client, run, "failed");
    return run ?? null;
  });
}

async function recordFinish(run: ReleaseRun, state: ReleaseState, client: PoolClient): Promise<void> {
  await recordActivity(
    {
      kind: "release.finished",
      lang: run.lang,
      actorId: null,
      detail: {
        section: run.section,
        state: state as "done" | "unchanged" | "failed" | "awaiting_review",
        ...(run.version ? { version: run.version } : {}),
      },
      team: run.teamId,
    },
    client,
  );
}

/**
 * At most one version of a pack waits for review: the newest waiting one, as its team, section and
 * language go, and every older one waiting is `superseded`. Called once a row of the pack has
 * come to wait. Takes a lock on the pack until the commit, so a failed promotion putting its
 * version back and a newer version settling to wait each see the other's commit, and two versions
 * never both wait.
 */
async function keepNewestWaiting(client: PoolClient, pack: Pick<ReleaseRun, "teamId" | "section" | "lang">): Promise<void> {
  await client.query(`select pg_advisory_xact_lock(hashtext('release_run_pack:' || $1 || ':' || $2 || ':' || $3))`, [
    pack.teamId, pack.section, pack.lang,
  ]);
  await client.query(
    `update "release_run" r set "state" = 'superseded'
      where r."state" = 'awaiting_review' and r."teamId" = $1 and r."section" = $2 and r."lang" = $3
        and r."id" <> (select n."id" from "release_run" n
                        where n."state" = 'awaiting_review' and n."teamId" = $1 and n."section" = $2 and n."lang" = $3
                        order by n."createdAt" desc, n."id" desc limit 1)`,
    [pack.teamId, pack.section, pack.lang],
  );
}

/**
 * The waiting versions a finished release replaced. One listed at once replaces them all: approving
 * one would undo it, and is refused. One that changed nothing still took the pack's preview off the
 * Preview channel (publish.mjs), unless it was only staged.
 */
async function supersedeReplaced(client: PoolClient, run: ReleaseRun, state: ReleaseState): Promise<void> {
  const listed = state === "done" && !run.stage;
  const previewEnded = state === "unchanged" && (!run.stage || run.preview);
  if (!listed && !previewEnded) return;
  await client.query(
    `update "release_run" set "state" = 'superseded'
      where "state" = 'awaiting_review' and "teamId" = $1 and "section" = $2 and "lang" = $3
        and "createdAt" <= (select "createdAt" from "release_run" where "id" = $4) and ("preview" or $5)`,
    [run.teamId, run.section, run.lang, run.id, listed],
  );
}

/**
 * The staged run a promotion lists: `done` once it is listed, since `done` is what players have.
 * When listing it failed or was cancelled, it waits for review again with the reason, unless a
 * newer version of the same pack came to wait meanwhile, which replaces it.
 */
async function settlePromoted(client: PoolClient, promote: ReleaseRun, state: ReleaseState): Promise<void> {
  if (state === "done") {
    const { rows } = await client.query<ReleaseRun>(
      `update "release_run" set "state" = 'done', "error" = null, "finishedAt" = now()
        where "id" = $1 and "state" = 'approved' returning ${COLUMNS}`,
      [promote.promotes],
    );
    if (rows[0]) await recordFinish(rows[0], "done", client);
    return;
  }
  const { rowCount } = await client.query(
    `update "release_run" set "state" = 'awaiting_review', "error" = $2 where "id" = $1 and "state" = 'approved'`,
    [promote.promotes, `Approving failed: ${promote.error ?? "the promotion did not finish"}`],
  );
  if (rowCount) await keepNewestWaiting(client, promote);
}

/** A rejected preview that is still listed waits for review again with the reason, so it can be rejected again. */
async function settleWithdrawn(client: PoolClient, withdraw: ReleaseRun, state: ReleaseState): Promise<void> {
  if (state === "done") return;
  const { rowCount } = await client.query(
    `update "release_run" set "state" = 'awaiting_review', "error" = $2 where "id" = $1 and "state" = 'rejected'`,
    [withdraw.promotes, `Taking it off the Preview channel failed: ${withdraw.error ?? "the withdrawal did not finish"}`],
  );
  if (rowCount) await keepNewestWaiting(client, withdraw);
}

/**
 * What settling a run of each kind does besides its own row, in the same transaction. A promotion
 * settles the staged run it lists; a promotion or delisting is recorded as the review that asked
 * for it (review.ts).
 */
const SETTLE: Record<ReleaseKind, (client: PoolClient, run: ReleaseRun, state: ReleaseState) => Promise<void>> = {
  release: async (client, run, state) => {
    await supersedeReplaced(client, run, state);
    await recordFinish(run, state, client);
  },
  promote: async (client, run, state) => {
    if (run.promotes) await settlePromoted(client, run, state);
  },
  withdraw: async (client, run, state) => {
    if (run.promotes) await settleWithdrawn(client, run, state);
  },
  // The last delisting of a team being deleted deletes it.
  delist: (client, run) => settleDeletion(client, run),
};

type RunPatch = Partial<Pick<ReleaseRun, "state" | "githubRunId" | "githubUrl" | "step" | "error" | "version" | "staged">> & {
  /** Kept in its own column, out of COLUMNS: a quests pack's runs to thousands of lines. */
  takes?: SelectedTakes | null;
};

/**
 * Records the icon the team set for the run's section as the one its build uses, and returns it;
 * null for the default. Taken here, not at the press: a queued run builds with what is set when it starts.
 */
export async function recordIcon(run: Pick<ReleaseRun, "id" | "teamId" | "lang" | "section">): Promise<Buffer | null> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<{ icon: Buffer | null }>(
      `update "release_run" set "icon" = (
         select "tga" from "pack_icon" where "teamId" = $2 and "lang" = $3 and "section" = $4
       ) where "id" = $1 returning "icon"`,
      [run.id, run.teamId, run.lang, run.section],
    );
    return rows[0]?.icon ?? null;
  });
}

export async function updateRun(id: string, patch: RunPatch): Promise<ReleaseRun> {
  return (await applyUpdate(id, patch)).run;
}

/** updateRun, saying whether this call wrote it: the first of two workers settling a run does. */
export async function applyUpdate(id: string, patch: RunPatch): Promise<{ run: ReleaseRun; changed: boolean }> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows: before } = await client.query<ReleaseRun>(
      `select ${COLUMNS} from "release_run" where "id" = $1 for update`,
      [id],
    );
    if (!before[0]) throw new RunGoneError(id);
    // Each process polls on its own, so a slower one can arrive after another has settled the
    // run; its write would take the lock again, or clash with the next press's.
    if (isSettled(before[0].state)) return { run: before[0], changed: false };
    const settles = patch.state && isSettled(patch.state) ? patch.state : null;
    const { rows } = await client.query<ReleaseRun>(
      `update "release_run" set
         "state" = coalesce($2, "state"),
         "githubRunId" = coalesce($3, "githubRunId"),
         "githubUrl" = coalesce($4, "githubUrl"),
         "step" = coalesce($5, "step"),
         "error" = coalesce($6, "error"),
         "version" = coalesce($7, "version"),
         "staged" = coalesce($9, "staged"),
         "takes" = coalesce($10, "takes"),
         "finishedAt" = case when $8 then coalesce("finishedAt", now()) else "finishedAt" end
       where "id" = $1 returning ${COLUMNS}`,
      [id, patch.state ?? null, patch.githubRunId ?? null, patch.githubUrl ?? null, patch.step ?? null,
       patch.error ?? null, patch.version ?? null, settles !== null, patch.staged ? JSON.stringify(patch.staged) : null,
       patch.takes ? JSON.stringify(patch.takes) : null],
    );
    const run = rows[0];
    // The older version goes once this one waits, and not before, so a build that fails leaves it
    // in place. One `approved` and being listed is let finish (settlePromoted replaces it if that
    // fails); listing this one after it is then refused, as staged over an older rev. approve()
    // holds the row's lock, so this sees its state.
    if (settles === "awaiting_review") await keepNewestWaiting(client, run);
    if (settles) await SETTLE[run.kind](client, run, settles);
    return { run, changed: true };
  });
}

/** Per section, its newest run that released something. */
export async function lastDoneRuns(lang: Lang): Promise<ReleaseRun[]> {
  return readAs<ReleaseRun>(
    lang,
    `select distinct on ("section") ${COLUMNS} from "release_run"
      where "lang" = $1 and "kind" = 'release' and "state" = 'done' order by "section", "createdAt" desc`,
    [lang],
  );
}

export async function recentRuns(lang: Lang, limit: number): Promise<ReleaseRun[]> {
  // A team can hold several languages, and a language no team owns reads as empty.
  return readAs<ReleaseRun>(
    lang,
    `select ${COLUMNS} from "release_run" where "lang" = $1 and "kind" not in ('promote', 'withdraw') order by "createdAt" desc limit $2`,
    [lang, limit],
  );
}

/**
 * Per section, when the newest run that brought players up to date started: one that released,
 * or that found nothing to. Counted from the start because the build reads the takes then.
 */
export async function lastReleasedAt(lang: Lang): Promise<Map<string, Date>> {
  const rows = await readAs<{ section: string; at: Date }>(
    lang,
    `select "section", max(coalesce("startedAt", "createdAt")) as "at" from "release_run"
      where "lang" = $1 and "kind" = 'release' and "state" in ('done', 'unchanged') group by "section"`,
    [lang],
  );
  return new Map(rows.map((row) => [row.section, row.at]));
}

/**
 * The sections whose icon the team has changed since the newest release that brought players up
 * to date: a new icon is something to release even when no line changed.
 */
export async function iconChangedSections(lang: Lang): Promise<ReleaseSection[]> {
  const rows = await readAs<{ section: ReleaseSection }>(
    lang,
    `select s."section" from unnest($2::text[]) s("section")
      where (select md5("tga") from "pack_icon" where "teamId" = spoken_team() and "lang" = $1 and "section" = s."section")
        is distinct from
            (select md5("icon") from "release_run" where "teamId" = spoken_team() and "lang" = $1 and "section" = s."section"
                and "kind" = 'release' and "state" in ('done', 'unchanged')
              order by coalesce("startedAt", "createdAt") desc limit 1)`,
    [lang, RELEASE_SECTIONS],
  );
  return rows.map((row) => row.section);
}

/**
 * The releases of `section` in `lang` that gave its pack a version, newest first, with when each
 * started: a release builds from the takes live when it starts. What a report page weighs the
 * player's pack and the line's live take against. Public, as every pack's .toc on the channel
 * says the same, so read across teams. Releases made before the site ran them have no row.
 */
export async function packReleases(section: string, lang: Lang): Promise<PackRelease[]> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<{ version: string; at: Date }>(
      `select "version", coalesce("startedAt", "createdAt") as "at" from "release_run"
        where "section" = $1 and "lang" = $2 and "kind" = 'release' and "state" = 'done' and "version" is not null
        order by "createdAt" desc`,
      [section, lang],
    );
    return rows.map((row) => ({ version: row.version, at: row.at.toISOString() }));
  });
}

/** Per language, the version the newest release of `section` gave its pack: what triage flags against. */
export async function latestPackVersions(section: string): Promise<PackVersions> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<{ lang: string; version: string }>(
      `select distinct on ("lang") "lang", "version" from "release_run"
        where "section" = $1 and "kind" = 'release' and "state" = 'done' and "version" is not null
        order by "lang", "createdAt" desc`,
      [section],
    );
    return Object.fromEntries(rows.map((row) => [row.lang, row.version]));
  });
}
