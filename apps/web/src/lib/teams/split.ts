/**
 * The split of a language's voice actors out of its plain team into a voice actor team
 * (docs/platform/VOICE_ACTOR_TEAMS.md, *The split*): its record-only members and every recording
 * move, its text overrides and ignores are copied. Activity and reports stay where they were.
 *
 * The recordings' archive objects are not touched: a read finds an object by its hash in whichever
 * bucket holds a copy, so a row that changes team still plays.
 */
import "server-only";

import { recordActivity } from "@/lib/activity/store";
import { ALL_TEAMS, actAs, inTransaction } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import type { Capability } from "@/lib/permissions";

import { TeamError } from "./admin";
import type { TeamId } from "./store";

export type SplitResult = {
  moved: string[];
  /** Members who record and hold another role too, left for the site owner to decide. */
  kept: { userId: string; capabilities: Capability[] }[];
  recordings: number;
  overrides: number;
  ignores: number;
};

/** Run again, it moves what is new but copies overrides and ignores again, so run it once. */
export async function splitVoiceActors(lang: Lang, from: TeamId, to: TeamId, actorId: string): Promise<SplitResult> {
  return inTransaction(async (client) => {
    await actAs(client, ALL_TEAMS);
    if (from === to) throw new TeamError("The voice actors are already in this team.", 409);
    // Locked, so two clicks run one after the other and the second finds nothing left to move.
    const { rows: teams } = await client.query<{ id: TeamId; slug: string; kind: string; game: Game; deleting: boolean }>(
      `select t."id", t."slug", t."kind", t."game", t."deletingAt" is not null as "deleting"
         from "team" t join "team_language" l on l."teamId" = t."id" and l."lang" = $3
        where t."id" in ($1, $2) order by t."id" for update of t`,
      [from, to, lang],
    );
    const source = teams.find((team) => team.id === from);
    const target = teams.find((team) => team.id === to);
    if (!source || !target) throw new TeamError(`Both teams must voice ${lang}.`, 409);
    // A line of one game is not the other's line of the same id.
    if (source.game !== target.game) throw new TeamError("The teams work on different games.", 409);
    if (target.kind !== "va") throw new TeamError(`${target.slug} is not a voice actor team.`, 409);
    if (target.deleting || source.deleting) throw new TeamError("A team being deleted takes no members.", 409);

    // A version the target already has would break its unique key and split that file's history.
    const { rows: clashes } = await client.query<{ file: string }>(
      `select r."file" from "recording" r
        where r."teamId" = $1 and r."lang" = $3
          and exists (select 1 from "recording" o where o."teamId" = $2 and o."source" = r."source"
                         and o."lang" = r."lang" and o."file" = r."file" and o."version" = r."version")
        limit 1`,
      [from, to, lang],
    );
    if (clashes.length) {
      throw new TeamError(`${target.slug} already has its own recording of ${clashes[0].file}, so the recordings cannot move.`, 409);
    }

    const { rows: members } = await client.query<{ userId: string; capabilities: Capability[] }>(
      `select "userId", array_agg("capability" order by "capability") as "capabilities"
         from "team_member" where "teamId" = $1 and "lang" = $2
        group by "userId" having bool_or("capability" = 'record') order by "userId"`,
      [from, lang],
    );
    const moved = members.filter((member) => member.capabilities.length === 1).map((member) => member.userId);
    const kept = members.filter((member) => member.capabilities.length > 1);
    // Deleted first: the one-team check is deferred to the commit, by which time they are in one.
    await client.query(
      `with "gone" as (
         delete from "team_member" where "teamId" = $1 and "lang" = $3 and "userId" = any($4::text[]) returning *
       )
       insert into "team_member" ("teamId", "userId", "lang", "capability", "grantedAt", "grantedBy")
       select $2, "userId", "lang", "capability", "grantedAt", "grantedBy" from "gone"
       on conflict do nothing`,
      [from, to, lang, moved],
    );

    const recordings = (
      await client.query(`update "recording" set "teamId" = $2 where "teamId" = $1 and "lang" = $3`, [from, to, lang])
    ).rowCount ?? 0;
    const overrides = (
      await client.query(
        `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "originalHash", "spokenHash", "spokenHashes", "updatedAt", "updatedBy")
         select $2, "lang", "source", "lineId", "text", "originalHash", "spokenHash", "spokenHashes", "updatedAt", "updatedBy"
           from "text_override" where "teamId" = $1 and "lang" = $3
         on conflict do nothing`,
        [from, to, lang],
      )
    ).rowCount ?? 0;
    const ignores = (
      await client.query(
        `insert into "line_ignore" ("teamId", "lang", "lineId", "reason", "createdAt", "createdBy")
         select $2, "lang", "lineId", "reason", "createdAt", "createdBy"
           from "line_ignore" where "teamId" = $1 and "lang" = $3
         on conflict do nothing`,
        [from, to, lang],
      )
    ).rowCount ?? 0;

    const done: SplitResult = { moved, kept, recordings, overrides, ignores };
    if (moved.length || recordings || overrides || ignores) {
      await recordActivity(
        {
          kind: "team.voice_actors_moved",
          lang,
          actorId,
          subject: target.slug,
          detail: { from: source.slug, moved: moved.length, kept: kept.length, recordings, overrides, ignores },
          team: to,
        },
        client,
      );
    }
    return done;
  });
}
