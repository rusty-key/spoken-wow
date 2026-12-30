/** Needs DATABASE_URL and migrations through 0118 applied. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Lang } from "@/lib/lang";

const jar = vi.hoisted(() => ({ page: undefined as string | undefined, rest: "" }));

// Outside a request without a page, as Next refuses it, so acting stays asActor's.
vi.mock("next/headers", () => ({
  headers: async () => {
    if (jar.page === undefined) throw new Error("`headers` was called outside a request scope");
    return new Headers({ "x-spoken-page": jar.page, "x-spoken-rest": jar.rest });
  },
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const { closeDb, db } = await import("@/lib/db");
const { asActor } = await import("./acting");
const { everyTeamOf, forgetTeams, plainTeamOf, sharedLangs } = await import("./store");
const { addMember, asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } = await import("./testing");
const { maySeeTeam, refuseUnseenTeam, teamLiveOverrides, teamsVoicing } = await import("./viewing");
const { requireSeenTeam } = await import("@/lib/lang-server");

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
  jar.rest = "";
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
    expect(teams[2]).toEqual({ id: b, slug: slugs.get(b), name: slugs.get(b), game: "classic" });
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

describe("requireSeenTeam", () => {
  const open = (page: string, rest: string) => {
    jar.page = page;
    jar.rest = rest;
    return asActor(user.id, () => requireSeenTeam(lang));
  };

  it("sends a member from another team's page to the same page of their own, query kept", async () => {
    // The front page's Backstage button and the addons' links name no team: the core one's.
    await expect(open(`/${lang}/quests`, `/${lang}/quests?q=1`)).rejects.toThrow(
      `redirect /${slugs.get(b)}/${lang}/quests?q=1`,
    );
    await expect(open(`/${slugs.get(d)}/${lang}/quests`, `/${lang}/quests`)).rejects.toThrow(
      `redirect /${slugs.get(b)}/${lang}/quests`,
    );
  });

  it("lets a member stay on their own team's page", async () => {
    await expect(open(`/${slugs.get(b)}/${lang}/quests`, `/${lang}/quests`)).resolves.toBeUndefined();
  });

  it("answers 404 to somebody in none of the teams", async () => {
    jar.page = `/${lang}/quests`;
    jar.rest = `/${lang}/quests`;
    await expect(requireSeenTeam(lang)).rejects.toThrow("not found");
  });
});

describe("requireSeenTeam for a page open to a maintainer of any language", () => {
  const maintains = (code: Lang, capability: "edit" | "text" = "edit") => ({
    role: "member",
    grants: [{ lang: code, capability }],
  });
  const open = (viewer: ReturnType<typeof maintains>) => {
    // The front page's Backstage button, on the page of a language the visitor has no team in.
    jar.page = `/${lang}/quests`;
    jar.rest = `/${lang}/quests?q=1`;
    return requireSeenTeam(lang, viewer);
  };

  it("sends somebody in none of the teams to the same page of a language they work in", async () => {
    await expect(open(maintains(otherLang))).rejects.toThrow(`redirect /${otherLang}/quests?q=1`);
  });

  it("sends them to their own team there, where that language has several", async () => {
    const second = await newTeamIn(otherLang, false, "test-view-e");
    try {
      await addMember(second, user.id, otherLang, "edit");
      await asSystem.query(`delete from "team_member" where "userId" = $1 and "lang" = $2`, [user.id, lang]);
      const [row] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [second]);
      await expect(asActor(user.id, () => open(maintains(otherLang)))).rejects.toThrow(
        `redirect /${row.slug}/${otherLang}/quests?q=1`,
      );
    } finally {
      await dropTeam(second);
    }
  });

  it("prefers their own team of the page's language", async () => {
    await expect(asActor(user.id, () => open(maintains(otherLang)))).rejects.toThrow(
      `redirect /${slugs.get(b)}/${lang}/quests?q=1`,
    );
  });

  it("answers 404 to somebody with no team to be sent to", async () => {
    await expect(open(maintains(lang, "text"))).rejects.toThrow("not found");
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
