/**
 * The voice actors who withdrew, and how many of their recordings still ship: the removals
 * clause 4 owes, for site owners on /back/agreements. Without this list, the withdrawal email
 * is the only reminder of a 30-day deadline.
 */
import "server-only";

import { ALL_TEAMS, queryIn } from "@/lib/db";

/** Clause 4's deadline for removing a withdrawn actor's recordings. */
export const REMOVAL_DAYS = 30;

export type Withdrawal = {
  userId: string;
  creditName: string;
  legalName: string;
  email: string;
  withdrawnAt: string;
  dueAt: string;
  note: string | null;
  /** Files whose newest kept recording is theirs, in any team: what the next release ships. */
  liveRecordings: number;
};

/**
 * Each actor's latest withdrawal, unless they have since accepted again, those still owing a
 * removal first. A row leaves the "owed" part by itself once their recordings are removed.
 */
export async function withdrawals(): Promise<Withdrawal[]> {
  return queryIn<Withdrawal>(
    ALL_TEAMS,
    `select * from (
     select w."userId", w."creditName", w."legalName", w."email", w."withdrawnAt",
            w."withdrawnAt" + make_interval(days => $1) as "dueAt", w."withdrawNote" as "note",
            (select count(*)::int from (
               select distinct on (r."teamId", r."source", r."lang", r."file") r."createdBy"
                 from "recording" r
                where r."deletedAt" is null
                  and (r."teamId", r."source", r."lang", r."file") in
                      (select "teamId", "source", "lang", "file" from "recording" where "createdBy" = w."userId")
                order by r."teamId", r."source", r."lang", r."file", r."version" desc
             ) live where live."createdBy" = w."userId") as "liveRecordings"
       from (select distinct on ("userId") * from "actor_agreement"
              where "withdrawnAt" is not null and "userId" is not null
              order by "userId", "withdrawnAt" desc) w
      where not exists (select 1 from "actor_agreement" a
                         where a."userId" = w."userId" and a."withdrawnAt" is null)
     ) owed
     order by ("liveRecordings" > 0) desc, "withdrawnAt"`,
    [REMOVAL_DAYS],
  );
}
