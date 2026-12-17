/**
 * One route per AI gate, called while working in a voice actor team and then in an AI team of the
 * same language. The session and its grants are mocked; teams, tokens and reads are real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import type { Viewer } from "@/lib/permissions";

const who = vi.hoisted(() => ({ viewer: { role: "admin", grants: [] } as Viewer, id: "" }));
// The page the call is made from, which names the team a site owner acts in.
const page = vi.hoisted(() => ({ path: null as string | null }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(page.path === null ? {} : { "x-spoken-page": page.path }),
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => ({ user: { id: who.id, role: who.viewer.role } }) } },
}));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => who.viewer,
}));
vi.mock("@/lib/generation/boot", () => ({ ensureQueueRunning: () => {}, queueWorker: () => null }));

import { GET as lexicon } from "@/app/api/generation/lexicon/route";
import { GET as queue } from "@/app/api/regenerate/queue/route";
import { GET as lexiconApi } from "@/app/api/v1/lexicon/route";
import { GET as models } from "@/app/api/voices/design/models/route";
import { POST as generator } from "@/app/api/voices/generator/route";
import { GET as subscription } from "@/app/api/voices/subscription/route";
import { POST as npcs } from "@/app/api/npcs/route";
import { requireAnyRegenerate } from "@/lib/generation/authz";
import { createToken } from "@/lib/tokens/store";

import { forgetTeams, teamsOf } from "./store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } from "./testing";

let lang: Lang;
let ai: string;
let va: string;
let user: Awaited<ReturnType<typeof testUser>>;

const at = (path: string) => `https://example.com${path}${path.includes("?") ? "&" : "?"}lang=${lang}`;
const actIn = async (team: string) => {
  const slug = (await teamsOf(lang)).find((each) => each.id === team)!.slug;
  page.path = `/${slug}/${lang}/quests`;
};

beforeEach(async () => {
  lang = await uniqueLang();
  ai = await newTeamIn(lang, true, "gate-ai");
  va = await newTeamIn(lang, false, "gate-va", "va");
  user = await testUser("test-ai-gate");
  who.id = user.id;
  who.viewer = { role: "admin", grants: [] };
});

afterEach(async () => {
  page.path = null;
  await asSystem.query(`delete from "api_token" where "userId" = $1`, [user.id]);
  for (const team of [ai, va]) await dropTeam(team);
  await dropLang(lang);
  forgetTeams();
  await user.cleanup();
});

afterAll(closeDb);

describe("a site owner's AI routes", () => {
  const calls: [string, () => Promise<Response>][] = [
    ["activating a generator (requireIn)", () => generator(new Request(at("/api/voices/generator"), { method: "POST", body: "{}" }))],
    ["the lexicon (requireIn)", () => lexicon(new Request(at("/api/generation/lexicon")))],
    ["design models (requireDesigner)", () => models(new Request(at("/api/voices/design/models")))],
    ["voice slots (requireVoiceViewer)", () => subscription(new Request(at("/api/voices/subscription")))],
    ["naming an NPC (requireAdmin)", () => npcs(new Request(at("/api/npcs"), { method: "POST", body: "{}" }))],
  ];

  it.each(calls)("refuses %s in a voice actor team", async (_, call) => {
    await actIn(va);
    expect((await call()).status).toBe(403);
  });

  it.each(calls)("lets %s past the gate in an AI team", async (_, call) => {
    await actIn(ai);
    expect((await call()).status).not.toBe(403);
  });

  it("leaves the voice actor team's language out of the queue's languages", async () => {
    await actIn(va);
    const { langs } = await requireAnyRegenerate();
    expect(langs).not.toContain(lang);
    await actIn(ai);
    expect((await requireAnyRegenerate()).langs).toContain(lang);
  });
});

describe("the queue for a grant that names only the language", () => {
  beforeEach(() => {
    who.viewer = { role: null, grants: [{ lang, capability: "regenerate" }] };
  });

  it("refuses a voice actor team's member", async () => {
    await addMember(va, user.id, lang, "edit");
    expect((await queue(new NextRequest("https://example.com/api/regenerate/queue"))).status).toBe(403);
  });

  it("answers an AI team's member", async () => {
    await addMember(ai, user.id, lang, "regenerate");
    expect((await queue(new NextRequest("https://example.com/api/regenerate/queue"))).status).toBe(200);
  });
});

describe("the text API's lexicon", () => {
  const read = async () => {
    const { token } = await createToken({
      userId: user.id, lang, access: "read", generate: false, label: "gate", expiresAt: new Date(Date.now() + 86_400_000),
    });
    return lexiconApi(new Request("https://example.com/api/v1/lexicon", { headers: { authorization: `Bearer ${token}` } }));
  };

  beforeEach(async () => {
    await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [user.id]);
  });

  it("refuses a site owner's token in a voice actor team", async () => {
    await addMember(va, user.id, lang, "edit");
    expect((await read()).status).toBe(403);
  });

  it("answers a site owner's token in an AI team", async () => {
    await addMember(ai, user.id, lang, "edit");
    expect((await read()).status).toBe(200);
  });
});
