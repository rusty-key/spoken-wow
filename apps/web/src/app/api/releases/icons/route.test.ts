/** A team admin's pack icons. Needs DATABASE_URL and migrations through 0152; the session is mocked. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { packIcons } from "@/lib/pack-icons/store";
import { decodeIcon, ICON_SIZE } from "@/lib/pack-icons/tga";
import { addMember, asSystem, ownTeam, testUser } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ id: "" }));

vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: who.id, role: "member" } }),
}));

import { DELETE, PUT } from "./[section]/route";

let admin: Awaited<ReturnType<typeof testUser>>;
let member: Awaited<ReturnType<typeof testUser>>;
let fr: Awaited<ReturnType<typeof ownTeam>>;

const red = () => {
  const rgba = new Uint8Array(ICON_SIZE * ICON_SIZE * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([255, 0, 0, 255], i);
  return rgba;
};

const put = (section: string, body: unknown) =>
  PUT(new Request(`http://x/api/releases/icons/${section}?lang=frFR`, { method: "PUT", body: JSON.stringify(body) }), {
    params: Promise.resolve({ section }),
  });
const remove = (section: string) =>
  DELETE(new Request(`http://x/api/releases/icons/${section}?lang=frFR`, { method: "DELETE" }), {
    params: Promise.resolve({ section }),
  });

beforeAll(async () => {
  admin = await testUser("pack-icons");
  member = await testUser("pack-icons");
  fr = await ownTeam("frFR");
  await addMember(fr.team, admin.id, "frFR", "admin");
  await addMember(fr.team, member.id, "frFR", "regenerate");
});

afterAll(async () => {
  await asSystem.query(`delete from "pack_icon" where "teamId" = $1`, [fr.team]);
  await asSystem.query(`delete from "team_member" where "userId" = any($1)`, [[admin.id, member.id]]);
  await fr.restore();
  await admin.cleanup();
  await member.cleanup();
  await closeDb();
});

describe("/api/releases/icons", () => {
  it("stores the team admin's image as the icon file the pack ships, and puts the default back", async () => {
    who.id = admin.id;
    expect((await put("places", { pixels: Buffer.from(red()).toString("base64") })).status).toBe(200);
    const stored = (await packIcons(fr.team, "frFR")).places;
    expect(stored).toBeDefined();
    expect(decodeIcon(Buffer.from(stored!, "base64"))?.rgba).toEqual(red());
    expect((await packIcons(fr.team, "frFR")).quests).toBeUndefined();

    expect((await remove("places")).status).toBe(200);
    expect((await packIcons(fr.team, "frFR")).places).toBeUndefined();
  });

  it("refuses a member who is not the team's admin", async () => {
    who.id = member.id;
    expect((await put("quests", { pixels: Buffer.from(red()).toString("base64") })).status).toBe(403);
    expect((await packIcons(fr.team, "frFR")).quests).toBeUndefined();
  });

  it("refuses an image of any other size, and a section that is not one", async () => {
    who.id = admin.id;
    expect((await put("quests", { pixels: Buffer.from(red().subarray(4)).toString("base64") })).status).toBe(400);
    expect((await put("quests", { pixels: "not base64!" })).status).toBe(400);
    expect((await put("lore", { pixels: Buffer.from(red()).toString("base64") })).status).toBe(404);
  });
});
