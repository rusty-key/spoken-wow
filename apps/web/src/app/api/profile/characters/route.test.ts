/** Needs DATABASE_URL and migrations through 0145; the session is mocked. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { TeamId } from "@/lib/teams/store";
import { addMember, asSystem, dropTeam, newTeamIn, testUser } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ id: "" as string | null }));

vi.mock("@/lib/session", () => ({
  currentSession: async () => (who.id ? { user: { id: who.id, role: "member" } } : null),
}));

import { GET, POST } from "./route";
import { DELETE } from "./[id]/route";

let member: Awaited<ReturnType<typeof testUser>>;
let stranger: Awaited<ReturnType<typeof testUser>>;
let team: TeamId;
let n = 0;
const guid = () => `Player-${Date.now() % 100000}-${(0xb0000000 + n++).toString(16).toUpperCase()}`;

const add = (body: unknown) =>
  POST(new Request("http://x/api/profile/characters", { method: "POST", body: JSON.stringify(body) }));
const remove = (id: string) =>
  DELETE(new Request(`http://x/api/profile/characters/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });

beforeAll(async () => {
  member = await testUser("profile-chars");
  stranger = await testUser("profile-chars");
  team = await newTeamIn("deDE", false, "profchar");
  await addMember(team, member.id, "deDE", "regenerate");
  await asSystem.query(`update "team" set "official" = true where "id" = $1`, [team]);
});

afterAll(async () => {
  await dropTeam(team);
  await member.cleanup();
  await stranger.cleanup();
  await closeDb();
});

describe("/api/profile/characters", () => {
  it("needs a session", async () => {
    who.id = null;
    expect((await GET()).status).toBe(401);
    expect((await add({ team, guid: guid() })).status).toBe(401);
  });

  it("refuses a GUID in another shape, saying what one looks like", async () => {
    who.id = member.id;
    const response = await add({ team, guid: "player-1-00ab12cd" });
    expect(response.status).toBe(400);
    expect((await response.json()).error).toMatch(/Player-1234-0ABC12EF/);
  });

  it("adds a member's character and lists it with their teams", async () => {
    who.id = member.id;
    const value = guid();
    const response = await add({ team, guid: value, label: "  Brock  " });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ guid: value, label: "Brock", status: "pending" });
    const listed = await (await GET()).json();
    expect(listed.teams.map((t: { id: string }) => t.id)).toContain(team);
    expect(listed.characters.some((c: { guid: string }) => c.guid === value)).toBe(true);
  });

  it("refuses someone outside the team, and the same GUID twice", async () => {
    who.id = stranger.id;
    expect((await add({ team, guid: guid() })).status).toBe(403);
    who.id = member.id;
    const value = guid();
    await add({ team, guid: value });
    expect((await add({ team, guid: value })).status).toBe(409);
  });

  it("asks for an approved character's removal, and 404s someone else's", async () => {
    who.id = member.id;
    const { id } = await (await add({ team, guid: guid() })).json();
    await asSystem.query(`update "developer_character" set "status" = 'approved' where "id" = $1`, [id]);
    who.id = stranger.id;
    expect((await remove(id)).status).toBe(404);
    who.id = member.id;
    expect(await (await remove(id)).json()).toEqual({ result: "removing" });
  });
});
