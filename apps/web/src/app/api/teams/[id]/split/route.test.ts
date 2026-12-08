/** Needs DATABASE_URL and migrations through 0157; the session is mocked. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { addMember, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ id: "", role: "admin" }));
vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: who.id, role: who.role } }),
}));

import { POST } from "./route";

let lang: Lang;
let core = "";
let va = "";
let ai = "";
let owner: Awaited<ReturnType<typeof testUser>>;
let actor: Awaited<ReturnType<typeof testUser>>;

const split = (team: string) =>
  POST(new Request(`http://x/api/teams/${team}/split?lang=${lang}`, { method: "POST" }), {
    params: Promise.resolve({ id: team }),
  });

beforeEach(async () => {
  lang = await uniqueLang();
  core = await newTeamIn(lang, true, "split-route-core");
  va = await newTeamIn(lang, false, "split-route-va", "va");
  ai = await newTeamIn(lang, false, "split-route-ai");
  owner = await testUser("test-split-route-owner");
  actor = await testUser("test-split-route-actor");
  await addMember(core, actor.id, lang, "record");
  who.id = owner.id;
  who.role = "admin";
});

afterEach(async () => {
  try {
    for (const team of [core, va, ai]) await dropTeam(team);
  } finally {
    await dropLang(lang);
    for (const user of [owner, actor]) await user.cleanup();
  }
});

afterAll(closeDb);

const teamOfActor = async () =>
  (await systemRows<{ teamId: string }>(`select "teamId" from "team_member" where "userId" = $1`, [actor.id]))[0]?.teamId;

describe("POST /api/teams/[id]/split", () => {
  it("moves the voice actors into a voice actor team, and answers what it did", async () => {
    const res = await split(va);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ moved: [actor.id], kept: [], recordings: 0, overrides: 0, ignores: 0 });
    expect(await teamOfActor()).toBe(va);
  });

  it("is a site owner's alone", async () => {
    who.role = "user";
    expect((await split(va)).status).toBe(403);
    expect(await teamOfActor()).toBe(core);
  });

  it("refuses an AI team, and the source team itself", async () => {
    expect((await split(ai)).status).toBe(409);
    expect((await split(core)).status).toBe(409);
    expect(await teamOfActor()).toBe(core);
  });

  it("needs a known language", async () => {
    const res = await POST(new Request(`http://x/api/teams/${va}/split`, { method: "POST" }), {
      params: Promise.resolve({ id: va }),
    });
    expect(res.status).toBe(400);
  });
});
