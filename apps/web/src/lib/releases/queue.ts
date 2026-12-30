import "server-only";

import { ALL_TEAMS, queryIn } from "@/lib/db";

import { readDropletRun } from "./droplet";
import { progressOf } from "./log";
import { isActive, UNSETTLED_STATES, type ReleaseQueue } from "./sections";
import { QUEUE_ORDER, type ReleaseRun } from "./store";

type Row = Pick<ReleaseRun, "id" | "kind" | "state" | "section" | "lang" | "step" | "promotes"> & { team: string; startedAt: Date };

/**
 * Every team's runs, so for site owners only. It never calls syncActive, which may start the next
 * run and hold the page while its takes are encoded.
 */
export async function releaseQueue(): Promise<ReleaseQueue> {
  const rows = await queryIn<Row>(
    ALL_TEAMS,
    `select "id", "kind", "state", "section", "lang", "step", "promotes",
            (select t."name" from "team" t where t."id" = "release_run"."teamId") as "team",
            coalesce("startedAt", "createdAt") as "startedAt"
       from "release_run" where "state" = any($1::text[]) order by "state" = 'queued', ${QUEUE_ORDER}`,
    [UNSETTLED_STATES],
  );
  const run = rows.find((row) => isActive(row.state)) ?? null;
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
