/**
 * Which process drains the queue.
 *
 * pm2 runs two cluster workers and a deploy replaces them one at a time, so without an
 * answer to this every restart would double the number of processes pulling jobs and the
 * concurrency budget would mean nothing.
 *
 * A session-scoped Postgres advisory lock, in the same namespace as the per-file locks in
 * lock.ts so there is one place in this codebase where advisory keys are accounted for. The
 * property that matters is that Postgres releases it when the connection goes away: a
 * process that crashes, is OOM-killed or has its cable pulled stops being the leader without
 * anything having to notice, which is exactly what a lease row in a table cannot promise.
 *
 * The lock is held on a client checked out of the pool and deliberately never returned. A
 * client handed back while still holding a session lock would take that lock with it into
 * the pool and block the queue until the process restarted - the failure lock.ts guards
 * against with its finally block, and the reason stop() unlocks before releasing.
 */
import fs from "node:fs";
import path from "node:path";

import type { PoolClient } from "pg";

import { db } from "@/lib/db";

import { LOCK_NAMESPACE } from "./lock";

export const QUEUE_LOCK_KEY = "regeneration-queue";

export async function tryAcquire(client: PoolClient, key: string): Promise<boolean> {
  const { rows } = await client.query<{ locked: boolean }>(
    "select pg_try_advisory_lock($1, hashtext($2)) as locked",
    [LOCK_NAMESPACE, key],
  );
  return rows[0]?.locked === true;
}

/**
 * Is this connection still the holder?
 *
 * A network drop or a pg_terminate_backend releases the lock while this process still
 * believes it leads, which is how two leaders happen. Asking pg_locks directly - restricted
 * to this backend's own pid - is the only answer that cannot be stale, and the query doubles
 * as the keepalive that stops an idle connection being reaped in the first place.
 *
 * hashtext returns a signed integer and pg_locks.objid is an oid, so the comparison needs an
 * explicit cast. Getting that wrong returns "not mine" forever and the queue silently stops,
 * which is why leader.test.ts asserts the true case rather than only the false one.
 */
export async function stillHeld(client: PoolClient, key: string): Promise<boolean> {
  const { rows } = await client.query<{ held: boolean }>(
    `select exists (
       select 1 from pg_locks
        where locktype = 'advisory'
          and classid = $1::int
          and objid = hashtext($2)::oid
          and pid = pg_backend_pid()
          and granted
     ) as held`,
    [LOCK_NAMESPACE, key],
  );
  return rows[0]?.held === true;
}

export async function release(client: PoolClient, key: string): Promise<void> {
  await client.query("select pg_advisory_unlock($1, hashtext($2))", [LOCK_NAMESPACE, key]);
}

/**
 * Whether this process's release is the one `current` names. A worker pm2 lost track of keeps
 * its old release through every reload, and leading the queue it fails what newer data breaks.
 */
export function isLiveRelease(cwd = process.cwd()): boolean {
  const match = cwd.match(/^(.*)\/releases\/[^/]+/);
  if (!match) return true;
  try {
    return fs.realpathSync(path.join(match[1], "current")) === match[0];
  } catch {
    return true;
  }
}

let warned = false;

function liveOrSay(): boolean {
  const live = isLiveRelease();
  if (!live && !warned) console.error("regeneration queue: not leading, this process's release is no longer live");
  warned = !live;
  return live;
}

export type Leader = {
  /** Whether this process currently leads. Read by the worker before every claim. */
  held(): boolean;
  /** Stand down: release the lock, hand the client back, stop contending. */
  stop(): Promise<void>;
};

/**
 * Contend for leadership until stopped.
 *
 * One timer doing two jobs: while not leading it retries the acquire, and while leading it
 * heartbeats. Failing either one stands the process down rather than assuming the best -
 * a leader that has quietly lost its lock is worse than no leader, because the next one is
 * already draining.
 */
export function startLeader(
  options: {
    key?: string;
    retryMs?: number;
    heartbeatMs?: number;
    live?: () => boolean;
    /** Whether this process has no takes in flight; a leader no longer live keeps the lock until then. */
    drained?: () => boolean;
    /** Past a reload's kill_timeout: a take that never settles must not hold the queue forever. */
    maxDrainMs?: number;
  } = {},
): Leader {
  const key = options.key ?? QUEUE_LOCK_KEY;
  const live = options.live ?? liveOrSay;
  const retryMs = options.retryMs ?? 5_000;
  const heartbeatMs = options.heartbeatMs ?? 10_000;
  const drained = options.drained ?? (() => true);
  const maxDrainMs = options.maxDrainMs ?? 60_000;

  let client: PoolClient | null = null;
  let leading = false;
  let drainingSince: number | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  // Bumped by stop(). A tick that resumes from an await after stop() has landed checks this
  // against the value it captured at the start and, on a mismatch, bails without writing to
  // `leading` or scheduling another timer - the world it was computing an answer for is gone.
  let generation = 0;

  async function standDown(): Promise<void> {
    leading = false;
    drainingSince = null;
    if (!client) return;
    const held = client;
    client = null;
    await release(held, key).catch(() => {});
    held.release();
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    const gen = generation;
    try {
      if (leading) {
        const stillOk = await stillHeld(client!, key);
        if (gen !== generation) return;
        // Re-read every beat: a rollback can make this release live again mid-drain.
        drainingSince = stillOk && !live() ? (drainingSince ?? Date.now()) : null;
        const drainOver = drainingSince !== null && (drained() || Date.now() - drainingSince >= maxDrainMs);
        if (!stillOk || drainOver) await standDown();
      } else if (live()) {
        if (!client) client = await db().connect();
        if (gen !== generation) return;
        const acquired = await tryAcquire(client, key);
        if (gen !== generation) return;
        leading = acquired;
        // Holding an idle connection out of the pool to lose the race every five seconds is
        // a waste of one of ten slots, so a loser gives its client back.
        if (!leading) await standDown();
      }
    } catch {
      // A broken connection is not a reason to crash the app: stand down, and the next tick
      // starts contending again with a fresh client.
      if (gen === generation) await standDown().catch(() => {});
    } finally {
      if (!stopped && gen === generation) {
        timer = setTimeout(() => {
          inFlight = tick();
        }, leading ? heartbeatMs : retryMs);
      }
    }
  }

  // stop() awaits this so "stopped" means quiescent, not merely flagged: a tick already
  // in flight when stop() is called can otherwise resume afterwards and overwrite whatever
  // standDown() just set, which is the whole bug this variable exists to close off.
  let inFlight: Promise<void> = tick();

  return {
    // live() too, so claiming stops at the swap rather than at the next heartbeat.
    held: () => leading && drainingSince === null && live(),
    async stop() {
      stopped = true;
      generation++;
      if (timer) clearTimeout(timer);
      await inFlight;
      await standDown();
    },
  };
}
