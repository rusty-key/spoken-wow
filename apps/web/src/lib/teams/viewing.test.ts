/** Needs DATABASE_URL and migrations through 0118 applied. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Lang } from "@/lib/lang";

const jar = vi.hoisted(() => ({ page: undefined as string | undefined }));

// Outside a request without a page, as Next refuses it, so acting stays asActor's.
vi.mock("next/headers", () => ({
  headers: async () => {
    if (jar.page === undefined) throw new Error("`headers` was called outside a request scope");
    return new Headers({ "x-spoken-page": jar.page, "x-spoken-rest": `${jar.page}?q=1` });
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { closeDb, db } = await import("@/lib/db");
const { asActor } = await import("./acting");
const { everyTeamOf, forgetTeams, plainTeamOf, sharedLangs } = await import("./store");
const { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } = await import("./testing");
const { requireSeenTeam } = await import("@/lib/lang-server");
const { maySeeTeam, ownPlace, refuseUnseenTeam, teamLiveOverrides, teamsVoicing } = await import("./viewing");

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

describe("maySeeTeam in a single-team language", () => {
  it("lets everybody see it, from the memo alone", async () => {
    const team = (await plainTeamOf(otherLang))!;
    const [row] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [team]);
    const pool = db();
    const queries = vi.spyOn(pool, "query");
    const connects = vi.spyOn(pool, "connect");

    expect(await maySeeTeam(otherLang, row.slug)).toBe(true);
    expect(queries).not.toHaveBeenCalled();
    expect(connects).not.toHaveBeenCalled();
  });
});

describe("maySeeTeam", () => {
  it("lets a member see their own team", async () => {
    expect(await asActor(user.id, () => maySeeTeam(lang, slugs.get(b)!))).toBe(true);
  });

  it("refuses a member another team, the core one included", async () => {
    expect(await asActor(user.id, () => maySeeTeam(lang, null))).toBe(false);
    expect(await asActor(user.id, () => maySeeTeam(lang, slugs.get(a)!))).toBe(false);
    expect(await asActor(user.id, () => maySeeTeam(lang, slugs.get(d)!))).toBe(false);
  });

  it("refuses somebody in none of the teams", async () => {
    expect(await maySeeTeam(lang, null)).toBe(false);
    expect(await maySeeTeam(lang, slugs.get(b)!)).toBe(false);
  });

  it("refuses a slug naming no team of the language", async () => {
    expect(await asActor(user.id, () => maySeeTeam(lang, slugs.get(c)!))).toBe(false);
    expect(await asActor(user.id, () => maySeeTeam(lang, "no-such-team"))).toBe(false);
  });
});

describe("ownPlace", () => {
  it("is the member's own team of the language", async () => {
    expect(await asActor(user.id, () => ownPlace(lang))).toEqual({ lang, team: slugs.get(b) });
  });

  it("is the member's team in another language, for a language they are in no team of", async () => {
    const e = await newTeamIn(otherLang, false, "test-view-e");
    try {
      // The maintainer of another language, sent from a page of a team they may not see.
      expect(await asActor(user.id, () => ownPlace(otherLang))).toEqual({ lang, team: slugs.get(b) });
    } finally {
      await dropTeam(e);
    }
  });

  it("is nowhere for somebody in no team", async () => {
    expect(await ownPlace(lang)).toBeUndefined();
  });
});

describe("requireSeenTeam", () => {
  it("sends a member on another team's page to the same page of their own", async () => {
    jar.page = `/${lang}/quests`;
    await expect(asActor(user.id, () => requireSeenTeam(lang))).rejects.toThrow(
      `redirect /${slugs.get(b)}/${lang}/quests?q=1`,
    );
  });

  it("lets a member see their own team's page", async () => {
    jar.page = `/${slugs.get(b)}/${lang}/quests`;
    await expect(asActor(user.id, () => requireSeenTeam(lang))).resolves.toBeUndefined();
  });

  it("answers 404 to somebody in no team", async () => {
    jar.page = `/${lang}/quests`;
    await expect(requireSeenTeam(lang)).rejects.toThrow("404");
  });
});

describe("refuseUnseenTeam", () => {
  const ask = (team?: string) => refuseUnseenTeam(new URLSearchParams(team ? { team } : {}), lang);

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
