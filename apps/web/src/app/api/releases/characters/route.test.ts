/** Needs DATABASE_URL and migrations through 0145; the session is mocked. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { addCharacter } from "@/lib/developer-characters/store";
import { addMember, asSystem, ownTeam, systemRows, testUser } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ id: "" }));

vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: who.id, role: "member" } }),
}));

import { GET } from "./route";
import { DELETE, POST } from "./[id]/route";

let admin: Awaited<ReturnType<typeof testUser>>;
let member: Awaited<ReturnType<typeof testUser>>;
let fr: Awaited<ReturnType<typeof ownTeam>>;
let de: Awaited<ReturnType<typeof ownTeam>>;
let n = 0;
const guid = () => `Player-${Date.now() % 100000}-${(0xc0000000 + n++).toString(16).toUpperCase()}`;

const list = (lang: string) => GET(new Request(`http://x/api/releases/characters?lang=${lang}`));
const decide = (lang: string, id: string, approve: boolean) =>
  POST(new Request(`http://x/api/releases/characters/${id}?lang=${lang}`, { method: "POST", body: JSON.stringify({ approve }) }), {
    params: Promise.resolve({ id }),
  });
const statusOf = async (id: string) =>
  (await systemRows<{ status: string }>(`select "status" from "developer_character" where "id" = $1`, [id]))[0]?.status ?? null;

beforeAll(async () => {
  admin = await testUser("release-chars");
  member = await testUser("release-chars");
  fr = await ownTeam("frFR");
  de = await ownTeam("deDE");
  await addMember(fr.team, admin.id, "frFR", "admin");
  await addMember(fr.team, member.id, "frFR", "regenerate");
  await addMember(de.team, member.id, "deDE", "regenerate");
});

afterAll(async () => {
  await asSystem.query(`delete from "team_member" where "userId" = any($1)`, [[admin.id, member.id]]);
  await fr.restore();
  await de.restore();
  await admin.cleanup();
  await member.cleanup();
  await closeDb();
});

describe("/api/releases/characters", () => {
  it("lets the team admin list and approve what waits", async () => {
    const waiting = await addCharacter(member.id, fr.team, guid(), "Brock");
    who.id = admin.id;
    const listed = await (await list("frFR")).json();
    expect(listed.characters.map((c: { id: string }) => c.id)).toContain(waiting.id);
    expect((await decide("frFR", waiting.id, true)).status).toBe(200);
    expect(await statusOf(waiting.id)).toBe("approved");
  });

  it("refuses a member who is not the team's admin", async () => {
    const waiting = await addCharacter(member.id, fr.team, guid(), null);
    who.id = member.id;
    expect((await list("frFR")).status).toBe(403);
    expect((await decide("frFR", waiting.id, true)).status).toBe(403);
    expect(await statusOf(waiting.id)).toBe("pending");
  });

  it("404s another team's character", async () => {
    const theirs = await addCharacter(member.id, de.team, guid(), null);
    who.id = admin.id;
    expect((await decide("frFR", theirs.id, true)).status).toBe(404);
    expect(await statusOf(theirs.id)).toBe("pending");
  });

  it("lets the team admin remove an approved character, and nobody else", async () => {
    const approved = await addCharacter(member.id, fr.team, guid(), null);
    await asSystem.query(`update "developer_character" set "status" = 'approved' where "id" = $1`, [approved.id]);
    const drop = (id: string) =>
      DELETE(new Request(`http://x/api/releases/characters/${id}?lang=frFR`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
    who.id = member.id;
    expect((await drop(approved.id)).status).toBe(403);
    who.id = admin.id;
    expect((await list("frFR").then((r) => r.json())).approved.map((c: { id: string }) => c.id)).toContain(approved.id);
    expect((await drop(approved.id)).status).toBe(200);
    expect(await statusOf(approved.id)).toBeNull();
  });
});
