/**
 * Developer characters against a real Postgres: row-level security and the GUID check live in
 * the schema. Needs DATABASE_URL and migrations applied.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { addMember, asSystem, dropTeam, newTeamIn, systemRows, testUser } from "@/lib/teams/testing";
import type { TeamId } from "@/lib/teams/store";

import {
  addCharacter,
  charactersOf,
  decideCharacter,
  DuplicateCharacterError,
  memberTeams,
  NotMemberError,
  dropApproved,
  removeCharacter,
  teamCharacters,
} from "./store";

let member: Awaited<ReturnType<typeof testUser>>;
let stranger: Awaited<ReturnType<typeof testUser>>;
let admin: Awaited<ReturnType<typeof testUser>>;
let team: TeamId;
let other: TeamId;
let n = 0;
// Unique per test run, so a leftover row from an earlier run cannot collide.
const guid = () => `Player-${Date.now() % 100000}-${(0xa0000000 + n++).toString(16).toUpperCase()}`;

beforeAll(async () => {
  [member, stranger, admin] = await Promise.all([testUser("dev-char"), testUser("dev-char"), testUser("dev-char")]);
  team = await newTeamIn("deDE", false, "devchar");
  other = await newTeamIn("frFR", false, "devchar-other");
  await addMember(team, member.id, "deDE", "regenerate");
  await addMember(other, member.id, "frFR", "regenerate");
  await asSystem.query(`update "team" set "official" = true where "id" = any($1)`, [[team, other]]);
});

afterAll(async () => {
  await dropTeam(team);
  await dropTeam(other);
  await Promise.all([member.cleanup(), stranger.cleanup(), admin.cleanup()]);
  await closeDb();
});

const statusOf = async (id: string) =>
  (await systemRows<{ status: string }>(`select "status" from "developer_character" where "id" = $1`, [id]))[0]?.status ?? null;

describe("developer characters", () => {
  it("lists the teams a person works in", async () => {
    expect((await memberTeams(member.id)).map((t) => t.id).sort()).toEqual([team, other].sort());
    expect(await memberTeams(stranger.id)).toEqual([]);
  });

  it("adds a member's character as pending, with the team's name", async () => {
    const added = await addCharacter(member.id, team, guid(), "Brock (Hydraxian)");
    const mine = await charactersOf(member.id);
    const row = mine.find((c) => c.id === added.id);
    expect(row).toMatchObject({ status: "pending", label: "Brock (Hydraxian)", teamId: team });
    expect(row?.teamName).toMatch(/^devchar-/);
  });

  it("refuses a non-member and a GUID already in the team", async () => {
    await expect(addCharacter(stranger.id, team, guid(), null)).rejects.toBeInstanceOf(NotMemberError);
    const same = guid();
    await addCharacter(member.id, team, same, null);
    await expect(addCharacter(member.id, team, same, null)).rejects.toBeInstanceOf(DuplicateCharacterError);
  });

  it("deletes a pending removal at once and asks the team admin to remove an approved one", async () => {
    const pending = await addCharacter(member.id, team, guid(), null);
    expect(await removeCharacter(member.id, pending.id)).toBe("deleted");
    expect(await statusOf(pending.id)).toBeNull();

    const approved = await addCharacter(member.id, team, guid(), null);
    expect(await decideCharacter(team, approved.id, true, admin.id)).toBe(true);
    expect(await removeCharacter(stranger.id, approved.id)).toBeNull();
    expect(await removeCharacter(member.id, approved.id)).toBe("removing");
    expect(await statusOf(approved.id)).toBe("removing");
  });

  it("approves and rejects additions and removals", async () => {
    const add = await addCharacter(member.id, team, guid(), null);
    const drop = await addCharacter(member.id, team, guid(), null);
    await decideCharacter(team, drop.id, true, admin.id);
    await removeCharacter(member.id, drop.id);
    const waiting = (await teamCharacters(team)).map((c) => c.id);
    expect(waiting).toEqual(expect.arrayContaining([add.id, drop.id]));

    expect(await decideCharacter(team, drop.id, false, admin.id)).toBe(true);
    expect(await statusOf(drop.id)).toBe("approved");
    await removeCharacter(member.id, drop.id);
    expect(await decideCharacter(team, drop.id, true, admin.id)).toBe(true);
    expect(await statusOf(drop.id)).toBeNull();

    expect(await decideCharacter(team, add.id, false, admin.id)).toBe(true);
    expect(await statusOf(add.id)).toBeNull();
  });

  it("decides nothing for another team's character", async () => {
    const theirs = await addCharacter(member.id, other, guid(), null);
    expect(await decideCharacter(team, theirs.id, true, admin.id)).toBe(false);
    expect(await statusOf(theirs.id)).toBe("pending");
    expect((await teamCharacters(team)).some((c) => c.id === theirs.id)).toBe(false);
  });

  it("lets the team admin remove an approved character, even one whose owner left", async () => {
    const left = await addCharacter(member.id, team, guid(), null);
    await decideCharacter(team, left.id, true, admin.id);
    expect((await teamCharacters(team)).find((c) => c.id === left.id)?.status).toBe("approved");
    expect(await dropApproved(other, left.id)).toBe(false);
    expect(await dropApproved(team, left.id)).toBe(true);
    expect(await statusOf(left.id)).toBeNull();
  });

  it("leaves out a team that is not official: its releases ship no characters", async () => {
    const community = await newTeamIn("esES", false, "devchar-community");
    await addMember(community, member.id, "esES", "regenerate");
    try {
      expect((await memberTeams(member.id)).some((t) => t.id === community)).toBe(false);
      await expect(addCharacter(member.id, community, guid(), null)).rejects.toBeInstanceOf(NotMemberError);
    } finally {
      await asSystem.query(`delete from "team_member" where "teamId" = $1`, [community]);
      await dropTeam(community);
    }
  });
});
