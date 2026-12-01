/**
 * Session mocked, writes real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { registerLanguages } from "@/lib/lang";
import { forgetLanguages } from "@/lib/languages/catalogue";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } from "@/lib/teams/testing";
import { forgetTeams } from "@/lib/teams/store";

const who = vi.hoisted(() => ({ role: null as string | null, id: "" }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => ({ user: { id: who.id, role: who.role } }) } },
}));

import { GET, POST } from "./route";

let admin: Awaited<ReturnType<typeof testUser>>;

const JAPANESE = { code: "jaJP", name: "Japanese", native: "日本語", bcp47: "ja-JP", provider: "ja" };

beforeAll(async () => {
  admin = await testUser("test-languages-route");
  who.id = admin.id;
});

beforeEach(() => {
  who.role = "admin";
});

afterEach(async () => {
  const teams = await systemRows<{ teamId: string }>(`select "teamId" from "team_language" where "lang" = 'jaJP'`);
  for (const { teamId } of teams) {
    for (const table of ["activity", "voice_assignment", "voice", "generation_setting", "queue_dismissal"]) {
      await asSystem.query(`delete from "${table}" where "teamId" = $1`, [teamId]);
    }
    await asSystem.query(`delete from "team_language" where "teamId" = $1`, [teamId]);
    await asSystem.query(`delete from "team_member" where "teamId" = $1`, [teamId]);
    await asSystem.query(`delete from "team" where "id" = $1`, [teamId]);
  }
  await asSystem.query(`delete from "language" where "code" = 'jaJP'`);
  forgetLanguages();
  forgetTeams();
  registerLanguages([]);
});

afterAll(async () => {
  await admin.cleanup();
  await closeDb();
});

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("https://example.com/api/languages", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("GET /api/languages", () => {
  it("offers a site owner every team of a language with several, a member theirs and no other language, anybody else none", async () => {
    const lang = await uniqueLang();
    const a = await newTeamIn(lang, true, "test-languages-a");
    const b = await newTeamIn(lang, false, "test-languages-b");
    const member = await testUser("test-languages-member");
    try {
      await addMember(b, member.id, lang, "edit");
      // Switched on, so somebody who is not an admin is offered it at all.
      await asSystem.query(`update "language" set "enabled" = true where "code" = $1`, [lang]);
      forgetTeams();
      const [[coreSlug], [otherSlug]] = await Promise.all(
        [a, b].map((team) => systemRows<{ slug: string; name: string }>(`select "slug", "name" from "team" where "id" = $1`, [team])),
      );
      const entry = async () =>
        ((await (await GET()).json()) as { languages: { code: string; teams?: unknown }[] }).languages.find(
          (language) => language.code === lang,
        );
      expect((await entry())?.teams).toEqual([
        { ...coreSlug, core: true },
        { ...otherSlug, core: false },
      ]);

      who.role = "member";
      who.id = member.id;
      expect((await entry())?.teams).toEqual([{ ...otherSlug, core: false }]);
      // A team works in its own languages only, English and the rest not offered.
      const codes = ((await (await GET()).json()) as { languages: { code: string }[] }).languages.map((l) => l.code);
      expect(codes).toEqual([lang]);
      // Switched off, it is still theirs to prepare.
      await asSystem.query(`update "language" set "enabled" = false where "code" = $1`, [lang]);
      expect((await entry())?.code).toBe(lang);
      await asSystem.query(`update "language" set "enabled" = true where "code" = $1`, [lang]);

      who.id = admin.id;
      expect((await entry())?.teams).toEqual([]);
    } finally {
      who.id = admin.id;
      await dropTeam(a);
      await dropTeam(b);
      await member.cleanup();
      await dropLang(lang);
    }
  });
});

describe("POST /api/languages", () => {
  it("adds a language, switched off, with one official team to hold its work", async () => {
    const response = await post(JAPANESE);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { languages: { code: string; name: string; enabled: boolean }[] };
    expect(body.languages.find((l) => l.code === "jaJP")).toEqual({ code: "jaJP", name: "Japanese", enabled: false });
    const teams = await systemRows<{ slug: string; official: boolean; packName: string }>(
      `select t."slug", t."official", tl."packName"
         from "team_language" tl join "team" t on t."id" = tl."teamId" where tl."lang" = 'jaJP'`,
    );
    expect(teams).toEqual([{ slug: "jajp", official: true, packName: "plain" }]);
    const [lang] = await systemRows<{ client: boolean }>(`select "client" from "language" where "code" = 'jaJP'`);
    expect(lang.client).toBe(false);
    expect((await (await GET()).json()).languages.some((l: { code: string }) => l.code === "jaJP")).toBe(true);
  });

  it("refuses a language the site already has", async () => {
    expect((await post(JAPANESE)).status).toBe(200);
    expect((await post(JAPANESE)).status).toBe(409);
    expect((await post({ ...JAPANESE, code: "deDE" })).status).toBe(409);
  });

  it("refuses a malformed field", async () => {
    expect((await post({ ...JAPANESE, code: "japan" })).status).toBe(400);
    expect((await post({ ...JAPANESE, provider: "jpn" })).status).toBe(400);
    expect((await post({ ...JAPANESE, bcp47: "ja" })).status).toBe(400);
    expect((await post({ ...JAPANESE, name: "  " })).status).toBe(400);
    expect((await post({ ...JAPANESE, native: "x".repeat(61) })).status).toBe(400);
    expect((await post({ ...JAPANESE, name: 5 })).status).toBe(400);
  });

  it("refuses a code a case-insensitive rewrite would take for a page", async () => {
    vi.stubEnv("SPOKEN_PAGE_SECTIONS", "quests,npcs,places");
    try {
      expect((await post({ ...JAPANESE, code: "npCS" })).status).toBe(400);
      expect(await systemRows(`select 1 from "language" where "code" = 'npCS'`)).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("is for site admins", async () => {
    who.role = null;
    expect((await post(JAPANESE)).status).toBe(403);
    const rows = await systemRows(`select 1 from "language" where "code" = 'jaJP'`);
    expect(rows).toHaveLength(0);
  });
});
