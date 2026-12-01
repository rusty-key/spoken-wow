/**
 * Game characters a team member asks to have tagged "Spoken Developer" in game. A team admin
 * approves each addition and removal; an official team's release ships its `approved` and
 * `removing` rows. A member who leaves the team keeps their approved rows until a team admin
 * removes them.
 */
import { ALL_TEAMS, query, withTeam } from "@/lib/db";
import type { TeamId, TeamRef } from "@/lib/teams/store";

/** What `/dump UnitGUID("player")` prints. The schema checks it too: it ends up in a pack's Lua. */
export const GUID_PATTERN = /^Player-[0-9]+-[0-9A-F]{8}$/;

export type CharacterStatus = "pending" | "approved" | "removing";

export type DeveloperCharacter = {
  id: string;
  teamId: TeamId;
  teamName: string;
  userId: string;
  email: string;
  guid: string;
  label: string | null;
  status: CharacterStatus;
};

export class NotMemberError extends Error {
  constructor() {
    super("you are not a member of that team");
  }
}

export class DuplicateCharacterError extends Error {
  constructor() {
    super("that character is already listed for the team");
  }
}

export class InvalidGuidError extends Error {
  constructor() {
    super("a GUID looks like Player-1234-0ABC12EF");
  }
}

const SELECT = `select c."id", c."teamId", t."name" as "teamName", c."userId", u."email", c."guid", c."label", c."status"
  from "developer_character" c join "team" t on t."id" = c."teamId" join "user" u on u."id" = c."userId"`;

/**
 * The official teams `userId` holds any capability in, leaving out one being deleted. Only an
 * official team's release ships its characters: Spoken appointed no one else's admin.
 */
export async function memberTeams(userId: string): Promise<TeamRef[]> {
  return query<TeamRef>(
    `select distinct t."id", t."slug", t."name" from "team_member" m join "team" t on t."id" = m."teamId"
      where m."userId" = $1 and t."official" and t."deletingAt" is null order by t."name"`,
    [userId],
  );
}

export async function charactersOf(userId: string): Promise<DeveloperCharacter[]> {
  return withTeam(ALL_TEAMS, async (client) =>
    (await client.query<DeveloperCharacter>(`${SELECT} where c."userId" = $1 order by t."name", c."created"`, [userId])).rows);
}

export async function addCharacter(userId: string, team: TeamId, guid: string, label: string | null): Promise<DeveloperCharacter> {
  if (!GUID_PATTERN.test(guid)) throw new InvalidGuidError();
  if (!(await memberTeams(userId)).some((t) => t.id === team)) throw new NotMemberError();
  return withTeam(team, async (client) => {
    const inserted = await client
      .query<{ id: string }>(
        `insert into "developer_character" ("teamId", "userId", "guid", "label") values ($1, $2, $3, $4) returning "id"`,
        [team, userId, guid, label],
      )
      .catch((error: { code?: string }) => {
        if (error.code === "23505") throw new DuplicateCharacterError();
        throw error;
      });
    return (await client.query<DeveloperCharacter>(`${SELECT} where c."id" = $1`, [inserted.rows[0].id])).rows[0];
  });
}

/** A pending character goes at once; an approved one waits for a team admin. Null when not theirs. */
export async function removeCharacter(userId: string, id: string): Promise<"deleted" | "removing" | null> {
  return withTeam(ALL_TEAMS, async (client) => {
    const deleted = await client.query(
      `delete from "developer_character" where "id" = $1 and "userId" = $2 and "status" = 'pending'`,
      [id, userId],
    );
    if (deleted.rowCount) return "deleted";
    const marked = await client.query(
      `update "developer_character" set "status" = 'removing' where "id" = $1 and "userId" = $2 and "status" = 'approved'`,
      [id, userId],
    );
    return marked.rowCount ? "removing" : null;
  });
}

/** What `team`'s admin has to decide: additions and removals. */
export async function waitingIn(team: TeamId): Promise<DeveloperCharacter[]> {
  return withTeam(team, async (client) =>
    (await client.query<DeveloperCharacter>(
      `${SELECT} where c."teamId" = $1 and c."status" in ('pending', 'removing') order by c."created"`,
      [team],
    )).rows);
}

/**
 * Approving adds a pending character and drops a removing one; rejecting drops the pending one and
 * keeps the removing one. False when `team` has no such character waiting.
 */
export async function decideCharacter(team: TeamId, id: string, approve: boolean, by: string): Promise<boolean> {
  return withTeam(team, async (client) => {
    const drop = approve ? "removing" : "pending";
    const keep = approve ? "pending" : "removing";
    const dropped = await client.query(
      `delete from "developer_character" where "id" = $1 and "teamId" = $2 and "status" = $3`,
      [id, team, drop],
    );
    if (dropped.rowCount) return true;
    const kept = await client.query(
      `update "developer_character" set "status" = 'approved', "decidedBy" = $4, "decided" = now()
        where "id" = $1 and "teamId" = $2 and "status" = $3`,
      [id, team, keep, by],
    );
    return Boolean(kept.rowCount);
  });
}

/** What `team` ships now, which its admin may take out without being asked. */
export async function approvedIn(team: TeamId): Promise<DeveloperCharacter[]> {
  return withTeam(team, async (client) =>
    (await client.query<DeveloperCharacter>(
      `${SELECT} where c."teamId" = $1 and c."status" = 'approved' order by c."created"`,
      [team],
    )).rows);
}

/** A team admin's own removal, for a character nobody asked to remove. False when not `team`'s. */
export async function dropApproved(team: TeamId, id: string): Promise<boolean> {
  return withTeam(team, async (client) => {
    const dropped = await client.query(
      `delete from "developer_character" where "id" = $1 and "teamId" = $2 and "status" = 'approved'`,
      [id, team],
    );
    return Boolean(dropped.rowCount);
  });
}
