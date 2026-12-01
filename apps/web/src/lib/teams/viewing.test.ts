/** Needs DATABASE_URL and migrations through 0118 applied. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Lang } from "@/lib/lang";

const jar = vi.hoisted(() => ({ page: undefined as string | undefined }));

// Outside a request without a page, as Next refuses it, so acting stays asActor's.
vi.mock("next/headers", () => ({
  headers: async () => {
    if (jar.page === undefined) throw new Error("`headers` was called outside a request scope");
    return new Headers({ "x-spoken-page": jar.page });
  },
}));

const { closeDb, db } = await import("@/lib/db");
const { asActor } = await import("./acting");
const { everyTeamOf, forgetTeams, plainTeamOf, sharedLangs } = await import("./store");
const { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } = await import("./testing");
const { seenTeam, teamLiveOverrides, teamsVoicing, teamView, viewedOther } = await import("./viewing");

let lang: Lang;
let otherLang: Lang;
let a: string;
let b: string;
let c: string;
let d: string;
let slugs: Map<string, string>;
let user: { id: string; cleanup: () => Promise<void> };
let tag: string;

beforeEach(async () => {
  lang = await uniqueLang();
  otherLang = await uniqueLang();
  a = await newTeamIn(lang, true, "test-view-a");
  b = await newTeamIn(lang, false, "test-view-b");
  d = await newTeamIn(lang, false, "test-view-0d");
  c = await newTeamIn(otherLang, true, "test-view-c");
  const rows = await systemRows<{ id: string; slug: string }>(`select "id", "slug" from "team" where "id" = any($1)`, [
    [a, b, c, d],
  ]);
  slugs = new Map(rows.map((row) => [row.id, row.slug]));
  user = await testUser("test-view");
  await addMember(b, user.id, lang, "admin");
  tag = randomUUID().slice(0, 8);
});

afterEach(async () => {
  vi.restoreAllMocks();
  jar.page = undefined;
  for (const table of ["take", "text_override"]) {
    await asSystem.query(`delete from "${table}" where "teamId" = any($1)`, [[a, b, c, d]]);
  }
  await user.cleanup();
  for (const team of [b, d, a, c]) await dropTeam(team);
  await dropLang(lang);
  await dropLang(otherLang);
  forgetTeams();
});

afterAll(closeDb);

describe("teamsVoicing", () => {
  it("lists the team with plain packs first, then the others by name, none marked", async () => {
    const teams = await teamsVoicing(lang);
    // "test-view-0d-…" sorts before "test-view-b-…", the reverse of the order they were made in.
    expect(teams.map((team) => team.id)).toEqual([a, d, b]);
    expect(teams[2]).toEqual({ id: b, slug: slugs.get(b), name: slugs.get(b) });
  });

  it("lists every team of a language none of whose teams has plain packs, by name", async () => {
    const bare = await uniqueLang();
    const y = await newTeamIn(bare, false, "test-view-y");
    const x = await newTeamIn(bare, false, "test-view-x");
    try {
      expect((await teamsVoicing(bare)).map((team) => team.id)).toEqual([x, y]);
    } finally {
      await dropTeam(x);
      await dropTeam(y);
      await dropLang(bare);
    }
  });

  it("answers a single-team language from the memo alone", async () => {
    await sharedLangs();
    await plainTeamOf(otherLang);
    const pool = db();
    const queries = vi.spyOn(pool, "query");
    const connects = vi.spyOn(pool, "connect");

    expect(await teamsVoicing(otherLang)).toEqual([]);

    expect(queries).not.toHaveBeenCalled();
    expect(connects).not.toHaveBeenCalled();
  });
});

describe("seenTeam in a single-team language", () => {
  it("is no rule at all, from the memo alone", async () => {
    const team = (await plainTeamOf(otherLang))!;
    const [row] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [team]);
    const pool = db();
    const queries = vi.spyOn(pool, "query");
    const connects = vi.spyOn(pool, "connect");

    expect(await seenTeam(otherLang, row.slug)).toBeUndefined();
    expect(queries).not.toHaveBeenCalled();
    expect(connects).not.toHaveBeenCalled();
  });
});

describe("seenTeam", () => {
  it("is a member's own team", async () => {
    expect(await asActor(user.id, () => seenTeam(lang, slugs.get(b)!))).toMatchObject({ id: b });
  });

  it("is nothing of another team for a member, the core one included", async () => {
    expect(await asActor(user.id, () => seenTeam(lang, null))).toBeNull();
    expect(await asActor(user.id, () => seenTeam(lang, slugs.get(a)!))).toBeNull();
    expect(await asActor(user.id, () => seenTeam(lang, slugs.get(d)!))).toBeNull();
  });

  it("is nothing for somebody in none of the teams", async () => {
    expect(await seenTeam(lang, null)).toBeNull();
    expect(await seenTeam(lang, slugs.get(b)!)).toBeNull();
  });

  it("is nothing for a slug naming no team of the language", async () => {
    expect(await asActor(user.id, () => seenTeam(lang, slugs.get(c)!))).toBeNull();
    expect(await asActor(user.id, () => seenTeam(lang, "no-such-team"))).toBeNull();
  });
});

describe("viewedOther", () => {
  const ask = (team?: string) => viewedOther(new URLSearchParams(team ? { team } : {}), lang);

  it("lets a member ask for their own team, and refuses the rest with a 404", async () => {
    expect(await asActor(user.id, () => ask(slugs.get(b)))).toBeNull();
    expect((await asActor(user.id, () => ask(slugs.get(a))))?.status).toBe(404);
    // No team named is the core team, which is not theirs.
    expect((await asActor(user.id, () => ask()))?.status).toBe(404);
  });

  it("refuses somebody in none of the teams", async () => {
    expect((await ask())?.status).toBe(404);
  });
});

describe("teamView", () => {
  it("is no view at all in a single-team language, from the memo alone", async () => {
    const single = await uniqueLang();
    const team = await newTeamIn(single, true, "test-view-single");
    try {
      await sharedLangs();
      const pool = db();
      const queries = vi.spyOn(pool, "query");
      const connects = vi.spyOn(pool, "connect");

      expect(await teamView(single)).toEqual({ teams: [], viewed: null, home: null });
      expect(queries).not.toHaveBeenCalled();
      expect(connects).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      await dropTeam(team);
      await dropLang(single);
    }
  });

  it("is no view in a language nobody owns", async () => {
    const unowned = await uniqueLang();
    try {
      expect(await teamView(unowned)).toEqual({ teams: [], viewed: null, home: null });
    } finally {
      await dropLang(unowned);
    }
  });

  it("is a member's own team at its address", async () => {
    jar.page = `/${slugs.get(b)}/${lang}/quests`;
    const view = await asActor(user.id, () => teamView(lang));
    expect(view.teams.map((team) => team.id)).toEqual([a, d, b]);
    expect(view.viewed).toMatchObject({ team: b, own: true });
    expect(view.home).toBe(slugs.get(a));
  });

  it("is a 404 at another team's address, the core team's included", async () => {
    for (const page of [`/${lang}/quests`, `/${slugs.get(d)}/${lang}/quests`]) {
      jar.page = page;
      await expect(asActor(user.id, () => teamView(lang))).rejects.toThrow();
    }
  });

  it("is a 404 for somebody in none of the teams", async () => {
    jar.page = `/${lang}/quests`;
    await expect(teamView(lang)).rejects.toThrow();
  });
});

describe("everyTeamOf", () => {
  it("groups a language under every team of it", async () => {
    const grouped = await everyTeamOf([lang, otherLang]);
    expect(grouped.get(a)).toEqual([lang]);
    expect(grouped.get(b)).toEqual([lang]);
    expect(grouped.get(c)).toEqual([otherLang]);
  });
});

describe("a team's live overrides", () => {
  beforeEach(async () => {
    await asSystem.query(
      `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes",
                           "createdAt", "credits", "durationSec", "spokenHash", "archiveFile", "sha256")
       values ($1, 'places', $2, $3, $4, 1, true, 'generated', 100, '2026-01-02T00:00:00Z', 42, 1.5, 'hash',
               'archive/x.mp3', null)`,
      [b, lang, `places/${tag}.mp3`, `p:${tag}`],
    );
    await asSystem.query(
      `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "spokenHash")
       values ($1, $2, 'places', $3, 'Their words', 'hash')`,
      [b, lang, `p:${tag}`],
    );
  });

  it("reads the override the take speaks", async () => {
    expect(await teamLiveOverrides(b, "places", lang)).toEqual(new Map([[`p:${tag}`, "Their words"]]));
  });
});
