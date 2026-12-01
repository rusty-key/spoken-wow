/**
 * A site owner acting inside the team the page's address names. The session and the request's
 * headers are mocked; the teams, members and rows are real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ALL_TEAMS, closeDb } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { withToken } from "@/lib/text-api/guard";
import { mintToken } from "@/lib/text-api/testing";

import { forgetTeams, ownerOrAll, queryAs, type TeamId } from "./store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } from "./testing";

const mocks = vi.hoisted(() => ({
  page: undefined as string | undefined,
  session: null as { user: { id: string; role: string | null } } | null,
  pageRead: vi.fn(),
  currentSession: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => {
      if (name !== "x-spoken-page") return null;
      mocks.pageRead();
      return mocks.page ?? null;
    },
  }),
}));
vi.mock("@/lib/session", () => ({ currentSession: mocks.currentSession }));

let lang: Lang;
let single: Lang;
let a: TeamId;
let b: TeamId;
let c: TeamId;
let owner: Awaited<ReturnType<typeof testUser>>;
let member: Awaited<ReturnType<typeof testUser>>;

/** The page the request is for, at `{ [lang]: slug }`'s address: an empty slug is the core team's. */
const choose = (choice: Record<string, string>) => {
  const [[code, slug]] = Object.entries(choice);
  mocks.page = slug ? `/${slug}/${code}/quests` : `/${code}/quests`;
};

beforeAll(async () => {
  lang = await uniqueLang();
  single = await uniqueLang();
  a = await newTeamIn(lang, true, "test-address-a");
  b = await newTeamIn(lang, false, "test-address-b");
  c = await newTeamIn(single, true, "test-address-c");
  owner = await testUser("test-address-owner");
  member = await testUser("test-address-member");
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [owner.id]);
  await addMember(a, member.id, lang, "regenerate");
});

beforeEach(() => {
  forgetTeams();
  mocks.page = undefined;
  mocks.session = null;
  mocks.pageRead.mockReset();
  mocks.currentSession.mockReset();
  mocks.currentSession.mockImplementation(async () => mocks.session);
});

afterEach(async () => {
  await asSystem.query(`delete from "line_ignore" where "lang" in ($1, $2)`, [lang, single]);
});

afterAll(async () => {
  await asSystem.query(`delete from "api_token" where "userId" = any($1)`, [[owner.id, member.id]]);
  for (const team of [a, b, c]) await dropTeam(team);
  await owner.cleanup();
  await member.cleanup();
  await dropLang(lang);
  await dropLang(single);
  await closeDb();
});

const slugOf = async (team: TeamId) =>
  (await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [team]))[0].slug;

async function ignoredBy(lineId: string): Promise<TeamId | null> {
  const rows = await systemRows<{ teamId: TeamId }>(`select "teamId" from "line_ignore" where "lineId" = $1`, [lineId]);
  return rows[0]?.teamId ?? null;
}

describe("a site owner's address", () => {
  it("acts in the team it names, for reads and writes", async () => {
    mocks.session = { user: { id: owner.id, role: "admin" } };
    choose({ [lang]: await slugOf(b) });
    expect(await ownerOrAll(lang)).toBe(b);
    await queryAs(lang, `insert into "line_ignore" ("lineId", "lang", "reason") values ('address-owner', $1, 'x')`, [lang]);
    expect(await ignoredBy("address-owner")).toBe(b);
  });

  it("wins over the site owner's own membership", async () => {
    await addMember(a, owner.id, lang, "regenerate");
    try {
      mocks.session = { user: { id: owner.id, role: "admin" } };
      choose({ [lang]: await slugOf(b) });
      expect(await ownerOrAll(lang)).toBe(b);
    } finally {
      await asSystem.query(`delete from "team_member" where "userId" = $1`, [owner.id]);
    }
  });

  it("the core team's empty entry wins over the site owner's own membership", async () => {
    await addMember(b, owner.id, lang, "regenerate");
    try {
      mocks.session = { user: { id: owner.id, role: "admin" } };
      choose({ [lang]: "" });
      expect(await ownerOrAll(lang)).toBe(a);
    } finally {
      await asSystem.query(`delete from "team_member" where "userId" = $1`, [owner.id]);
    }
  });

  it("naming no team of the language acts as before", async () => {
    mocks.session = { user: { id: owner.id, role: "admin" } };
    choose({ [lang]: "nope" });
    expect(await ownerOrAll(lang)).toBe(a);
    choose({ [lang]: await slugOf(c) });
    expect(await ownerOrAll(lang)).toBe(a);
  });

  it("without a choice acts in their own team, else the first the picker lists", async () => {
    mocks.session = { user: { id: owner.id, role: "admin" } };
    expect(await ownerOrAll(lang)).toBe(a);
    await addMember(b, owner.id, lang, "regenerate");
    try {
      expect(await ownerOrAll(lang)).toBe(b);
    } finally {
      await asSystem.query(`delete from "team_member" where "userId" = $1`, [owner.id]);
    }
  });
});

describe("anyone else's address", () => {
  it("changes nothing for a member, read or written, and is not read", async () => {
    mocks.session = { user: { id: member.id, role: "member" } };
    choose({ [lang]: await slugOf(b) });
    expect(await ownerOrAll(lang)).toBe(a);
    await queryAs(lang, `insert into "line_ignore" ("lineId", "lang", "reason") values ('address-member', $1, 'x')`, [lang]);
    expect(await ignoredBy("address-member")).toBe(a);
    expect(mocks.pageRead).not.toHaveBeenCalled();
  });

  it("changes nothing signed out, who works in no team", async () => {
    choose({ [lang]: await slugOf(b) });
    expect(await ownerOrAll(lang)).toBe(ALL_TEAMS);
    expect(mocks.pageRead).not.toHaveBeenCalled();
  });
});

describe("cost", () => {
  it("reads no address for a single-team language", async () => {
    mocks.session = { user: { id: owner.id, role: "admin" } };
    choose({ [lang]: await slugOf(b) });
    expect(await ownerOrAll(single)).toBe(c);
    expect(mocks.pageRead).not.toHaveBeenCalled();
  });
});

describe("a token", () => {
  const request = (token: string) =>
    new Request("https://example.com/api/v1", { headers: { authorization: `Bearer ${token}` } });

  it("acts as its owner's team, whatever the address names", async () => {
    // A browser that sends a site owner's session and page address along with the token.
    mocks.session = { user: { id: owner.id, role: "admin" } };
    choose({ [lang]: await slugOf(b) });
    const token = await mintToken(owner.id, lang, "read", false);
    let acted: unknown;
    const response = await withToken(request(token), {}, async () => {
      acted = await ownerOrAll(lang);
      return Response.json({});
    });
    expect(response.status).toBe(200);
    expect(acted).toBe(a);
    expect(mocks.pageRead).not.toHaveBeenCalled();
  });

  it("in a single-team language reads neither session nor address, and acts in no team elsewhere", async () => {
    mocks.session = { user: { id: owner.id, role: "admin" } };
    choose({ [lang]: await slugOf(b) });
    const token = await mintToken(owner.id, single, "read", false);
    let acted: unknown;
    const response = await withToken(request(token), {}, async () => {
      acted = await ownerOrAll(lang);
      return Response.json({});
    });
    expect(response.status).toBe(200);
    expect(acted).toBe(ALL_TEAMS);
    expect(mocks.pageRead).not.toHaveBeenCalled();
    expect(mocks.currentSession).not.toHaveBeenCalled();
  });
});
