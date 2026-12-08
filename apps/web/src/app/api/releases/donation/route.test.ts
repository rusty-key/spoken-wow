/** A team admin's donation link. Needs DATABASE_URL and migrations through 0155; the session is mocked. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { packDonation } from "@/lib/pack-donations/store";
import { addMember, asSystem, ownTeam, testUser } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ id: "" }));

vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: who.id, role: "member" } }),
}));

import { PUT } from "./route";

let admin: Awaited<ReturnType<typeof testUser>>;
let member: Awaited<ReturnType<typeof testUser>>;
let fr: Awaited<ReturnType<typeof ownTeam>>;

const put = (body: unknown) =>
  PUT(new Request("http://x/api/releases/donation?lang=frFR", { method: "PUT", body: JSON.stringify(body) }));

beforeAll(async () => {
  admin = await testUser("pack-donation");
  member = await testUser("pack-donation");
  fr = await ownTeam("frFR");
  await addMember(fr.team, admin.id, "frFR", "admin");
  await addMember(fr.team, member.id, "frFR", "regenerate");
});

afterAll(async () => {
  await asSystem.query(`delete from "pack_donation" where "teamId" = $1`, [fr.team]);
  await asSystem.query(`delete from "team_member" where "userId" = any($1)`, [[admin.id, member.id]]);
  await fr.restore();
  await admin.cleanup();
  await member.cleanup();
  await closeDb();
});

describe("/api/releases/donation", () => {
  it("stores the team admin's link for the language, and takes it away", async () => {
    who.id = admin.id;
    const response = await put({ url: " https://ko-fi.com/voixfr " });
    expect(response.status).toBe(200);
    expect((await response.json()).url).toBe("https://ko-fi.com/voixfr");
    expect(await packDonation(fr.team, "frFR")).toBe("https://ko-fi.com/voixfr");
    expect(await packDonation(fr.team, "deDE")).toBeNull();

    expect((await put({ url: "" })).status).toBe(200);
    expect(await packDonation(fr.team, "frFR")).toBeNull();
  });

  it("refuses a member who is not the team's admin", async () => {
    who.id = member.id;
    expect((await put({ url: "https://ko-fi.com/voixfr" })).status).toBe(403);
    expect(await packDonation(fr.team, "frFR")).toBeNull();
  });

  it("refuses a link that is no donation page", async () => {
    who.id = admin.id;
    expect((await put({ url: "https://example.com/pay" })).status).toBe(400);
    expect((await put({ url: "http://ko-fi.com/voixfr" })).status).toBe(400);
    expect((await put({ url: 42 })).status).toBe(400);
    expect(await packDonation(fr.team, "frFR")).toBeNull();
  });
});
