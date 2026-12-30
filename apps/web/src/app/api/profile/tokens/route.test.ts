/**
 * Creating, listing and revoking API tokens from a session, with the session and grants mocked
 * and the store real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Grant } from "@/lib/permissions";
import { asSystem, dropLang, dropTeam, newTeamIn, uniqueLang } from "@/lib/teams/testing";

const viewer = vi.hoisted(() => ({ id: "", role: null as string | null, grants: [] as Grant[] }));

vi.mock("@/lib/session", () => ({
  currentSession: async () => ({ user: { id: viewer.id, role: viewer.role } }),
}));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => ({ role: viewer.role, grants: viewer.grants }),
}));

import { GET as adminGet, DELETE as adminDelete } from "@/app/api/tokens/route";

import { DELETE } from "./[id]/route";
import { GET, POST } from "./route";

const USER = `test-tokens-${Math.random().toString(36).slice(2, 10)}`;
const OTHER = `${USER}-other`;
const FUTURE = () => new Date(Date.now() + 86_400_000).toISOString();

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("https://example.com/api/profile/tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

const VALID = () => ({ lang: "deDE", access: "write", label: "agent", expiresAt: FUTURE() });

function remove(id: string): Promise<Response> {
  return DELETE(new Request(`https://example.com/api/profile/tokens/${id}`, { method: "DELETE" }), {
    params: Promise.resolve({ id }),
  });
}

beforeAll(async () => {
  for (const id of [USER, OTHER]) {
    await asSystem.query(
      `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Tokens', $2, false)`,
      [id, `${id}@example.invalid`],
    );
  }
});

beforeEach(() => {
  viewer.id = USER;
  viewer.role = null;
  viewer.grants = [{ lang: "deDE", capability: "text" }];
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = any($1)`, [[USER, OTHER]]);
  await closeDb();
});

describe("POST /api/profile/tokens", () => {
  it("creates a text token for a story writer, and none that generates", async () => {
    viewer.grants = [{ lang: "enUS", capability: "stories" }];
    expect((await post({ ...VALID(), lang: "enUS" })).status).toBe(200);
    expect((await post({ ...VALID(), lang: "enUS", generate: true })).status).toBe(403);
    expect((await post(VALID())).status).toBe(403);
  });

  it("creates a token where the session holds text", async () => {
    const response = await post(VALID());
    expect(response.status).toBe(200);
    expect(((await response.json()) as { token: string }).token).toMatch(/^spk_/);
  });

  it("403 in a language where the session does not hold text", async () => {
    expect((await post({ ...VALID(), lang: "frFR" })).status).toBe(403);
  });

  it.each([
    ["label", { label: "  " }],
    ["access", { access: "admin" }],
    ["expiry that is missing", { expiresAt: undefined }],
    ["expiry that is unreadable", { expiresAt: "soon" }],
    ["expiry in the past", { expiresAt: new Date(Date.now() - 1000).toISOString() }],
    ["language", { lang: "xxXX" }],
  ])("400 on a bad %s", async (_name, change) => {
    expect((await post({ ...VALID(), ...change })).status).toBe(400);
  });
});

describe("generate tokens", () => {
  const TEXT: Grant = { lang: "deDE", capability: "text" };
  const REGEN: Grant = { lang: "deDE", capability: "regenerate" };

  it("lets a regenerate-only owner make a generate-only token", async () => {
    viewer.grants = [REGEN];
    const response = await post({ ...VALID(), access: "none", generate: true });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { row: { generate: boolean; access: string } }).row).toMatchObject({
      generate: true,
      access: "none",
    });
  });

  it("lets a regenerate-only owner make a write token, which writes their team's overrides", async () => {
    viewer.grants = [REGEN];
    const response = await post({ ...VALID(), access: "write" });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { row: { access: string } }).row.access).toBe("write");
  });

  it("lets a record-only owner make a write token in a voice actor team, not in an AI team", async () => {
    const lang = await uniqueLang();
    const va = await newTeamIn(lang, true, "tokens-va", "va");
    try {
      viewer.grants = [{ lang, capability: "record" }, { lang: "deDE", capability: "record" }];
      expect((await post({ ...VALID(), lang })).status).toBe(200);
      expect((await post(VALID())).status).toBe(403);
    } finally {
      await asSystem.query(`delete from "api_token" where "lang" = $1`, [lang]);
      await dropTeam(va);
      await dropLang(lang);
    }
  });

  it("403 for a read token where the owner holds neither text nor regenerate", async () => {
    viewer.grants = [{ lang: "deDE", capability: "configure" }];
    expect((await post({ ...VALID(), access: "read" })).status).toBe(403);
  });

  it("403 for generate with only text", async () => {
    viewer.grants = [TEXT];
    expect((await post({ ...VALID(), access: "read", generate: true })).status).toBe(403);
  });

  it("400 for no scope, and for a generate that is not a boolean", async () => {
    viewer.grants = [TEXT, REGEN];
    const none = await post({ ...VALID(), access: "none" });
    expect(none.status).toBe(400);
    expect(await none.json()).toEqual({ error: "a token must read, write, generate or submit packs" });
    expect((await post({ ...VALID(), access: "none", generate: "yes" })).status).toBe(400);
  });

  it("lets an owner with both make a write and generate token", async () => {
    viewer.grants = [TEXT, REGEN];
    const response = await post({ ...VALID(), access: "write", generate: true });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { row: { generate: boolean } }).row.generate).toBe(true);
  });
});

describe("packs tokens", () => {
  const PACKS = () => ({ access: "none", packs: true, label: "packs script", expiresAt: FUTURE() });

  it("lets a member with no grant make one, with no language", async () => {
    viewer.grants = [];
    const response = await post(PACKS());
    expect(response.status).toBe(200);
    expect(((await response.json()) as { row: unknown }).row).toMatchObject({
      lang: null,
      access: "none",
      generate: false,
      packs: true,
    });
  });

  it("drops a language a packs-only token has no use for", async () => {
    viewer.grants = [];
    const response = await post({ ...PACKS(), lang: "deDE" });
    expect(((await response.json()) as { row: { lang: unknown } }).row.lang).toBeNull();
  });

  it("still checks the grant behind text access asked for beside packs", async () => {
    viewer.grants = [];
    expect((await post({ ...PACKS(), access: "read", lang: "deDE" })).status).toBe(403);
    expect((await post({ ...PACKS(), access: "read" })).status).toBe(400);
  });

  it("400 for a packs that is not a boolean", async () => {
    expect((await post({ ...PACKS(), packs: "yes" })).status).toBe(400);
  });
});

describe("GET /api/profile/tokens", () => {
  it("lists the caller's tokens and never carries the token", async () => {
    const created = (await (await post(VALID())).json()) as { token: string; row: { id: string } };
    const body = await (await GET()).text();
    expect(body).toContain(created.row.id);
    expect(body).not.toContain(created.token);
  });
});

describe("DELETE /api/profile/tokens/[id]", () => {
  it("revokes the caller's own token", async () => {
    const { row } = (await (await post(VALID())).json()) as { row: { id: string } };
    expect((await remove(row.id)).status).toBe(200);
  });

  it("404 on another user's token", async () => {
    const { row } = (await (await post(VALID())).json()) as { row: { id: string } };
    viewer.id = OTHER;
    expect((await remove(row.id)).status).toBe(404);
  });

  it("404 on an id that is no uuid", async () => {
    expect((await remove("nope")).status).toBe(404);
  });
});

describe("/api/tokens", () => {
  it("403 for somebody who is no global admin", async () => {
    expect((await adminGet()).status).toBe(403);
    expect(
      (await adminDelete(new Request("https://example.com/api/tokens?id=x", { method: "DELETE" }))).status,
    ).toBe(403);
  });

  it("lets a global admin list and revoke anyone's", async () => {
    const { row } = (await (await post(VALID())).json()) as { row: { id: string } };
    viewer.id = OTHER;
    viewer.role = "admin";
    expect(await (await adminGet()).text()).toContain(row.id);
    const response = await adminDelete(
      new Request(`https://example.com/api/tokens?id=${row.id}`, { method: "DELETE" }),
    );
    expect(response.status).toBe(200);
  });
});
