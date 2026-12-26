import "server-only";

import { ALL_TEAMS, queryIn } from "@/lib/db";

import { readDropletRun } from "./droplet";
import { progressOf } from "./log";
import { isActive, UNSETTLED_STATES, type ReleaseQueue } from "./sections";
import type { ReleaseRun } from "./store";

type Row = Pick<ReleaseRun, "id" | "kind" | "state" | "section" | "lang" | "step" | "promotes"> & { team: string; startedAt: Date };

/**
 * What runs now, whichever team's, and how many runs each approved version waits behind. Site
 * owners only. Reads and never syncs: syncActive may start the next run, and encoding its takes
 * would hold the page. The tick (tick.ts) moves the queue on.
 */
export async function releaseQueue(): Promise<ReleaseQueue> {
  // In the order claimNext starts them.
  const rows = await queryIn<Row>(
    ALL_TEAMS,
    `select r."id", r."kind", r."state", r."section", r."lang", r."step", r."promotes", t."name" as "team",
            coalesce(r."startedAt", r."createdAt") as "startedAt"
       from "release_run" r join "team" t on t."id" = r."teamId"
      where r."state" = any($1::text[]) order by r."state" = 'queued', r."createdAt", r."id"`,
    [UNSETTLED_STATES],
  );
  const run = rows[0] && isActive(rows[0].state) ? rows[0] : null;
  const job = run ? await readDropletRun(run.id) : null;
  return {
    active: run && {
      id: run.id,
      kind: run.kind,
      team: run.team,
      section: run.section,
      lang: run.lang,
      startedAt: run.startedAt.toISOString(),
      progress: progressOf(run.step, job?.log),
    },
    ahead: Object.fromEntries(rows.flatMap((row, index) => (row.promotes ? [[row.promotes, index]] : []))),
  };
}
