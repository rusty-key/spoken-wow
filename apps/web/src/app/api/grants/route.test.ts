/**
 * Session and grants mocked, writes real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Game } from "@/lib/game";
import { forgetLanguages, loadLanguages } from "@/lib/languages/catalogue";
import type { Viewer } from "@/lib/permissions";
import { tableOf } from "@/lib/tables";
import { forgetTeams, sharedLangs } from "@/lib/teams/store";
import { addMember, asSystem, dropLang, dropTeam, newTeamIn, plainTeam, setTeamGame, systemRows, testUser, uniqueLang } from "@/lib/teams/testing";

const who = vi.hoisted(() => ({ viewer: { role: null, grants: [] } as Viewer, id: "" }));
// The address of the page the call is made from, which names the team a site owner acts in.
const page = vi.hoisted(() => ({ path: null as string | null }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(page.path === null ? {} : { "x-spoken-page": page.path }),
}));
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: async () => ({ user: { id: who.id, role: who.viewer.role } }) } },
}));
const sent = vi.hoisted(() => [] as { to: string; args: { url: string; capabilities: string[] } }[]);
const mail = vi.hoisted(() => ({ delivers: true }));
vi.mock("@/lib/email", () => ({
  sendInviteEmail: async (to: string, args: { url: string; capabilities: string[] }) => {
    sent.push({ to, args });
    return mail.delivers;
  },
  sendEmail: () => {},
  sendPasswordResetEmail: () => {},
}));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => who.viewer,
}));

import { grantsOf } from "@/lib/grants/store";
import { createInvite, lookupInvite, openInvite } from "@/lib/invites/store";

import { DELETE, GET, PUT } from "./route";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

let target: Awaited<ReturnType<typeof testUser>>;
let granter: Awaited<ReturnType<typeof testUser>>;
const email = () => `${target.id}@example.invalid`;

beforeAll(async () => {
  target = await testUser("test-grants-route");
  granter = await testUser("test-grants-route-by");
  who.id = granter.id;
  await asSystem.query(
    `insert into "language" ("code", "name", "native", "bcp47", "provider", "client", "enabled", "textByTeam")
     values ('xqGR', 'Xq', 'Xq', 'xq-GR', 'xq', false, false, true) on conflict do nothing`,
  );
  forgetLanguages();
  await loadLanguages();
});

beforeEach(async () => {
  sent.length = 0;
  await asSystem.query(`delete from "team_member" where "userId" = $1`, [granter.id]);
  await addMember(await plainTeam("deDE"), granter.id, "deDE", "admin");
  who.viewer = { role: null, grants: [{ lang: "deDE", capability: "admin" }] };
});

afterAll(async () => {
  await asSystem.query(`delete from "activity" where "subject" = $1 or "actorId" = $2`, [target.id, granter.id]);
  await asSystem.query(`delete from "language_grant" where "userId" = $1`, [target.id]);
  await asSystem.query(`delete from "team_member" where "userId" = any($1)`, [[target.id, granter.id]]);
  await asSystem.query(`delete from "language" where "code" = 'xqGR'`);
  forgetLanguages();
  await target.cleanup();
  await granter.cleanup();
  await closeDb();
});

function put(capabilities: string[], lang = "deDE"): Promise<Response> {
  return PUT(
    new Request("https://example.com/api/grants", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: email(), lang, capabilities }),
    }),
  );
}

function remove(capability: string, userId = target.id, lang = "deDE"): Promise<Response> {
  const params = new URLSearchParams({ userId, lang, capability });
  return DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }));
}

describe("/api/grants", () => {
  it("refuses a language admin text, alone or among what they may give", async () => {
    expect((await put(["text"])).status).toBe(403);
    expect((await put(["edit", "text"])).status).toBe(403);
    expect(await grantsOf(target.id)).toEqual([]);
  });

  it("lets a language admin give the team's edit", async () => {
    expect((await put(["edit"])).status).toBe(200);
    expect(await grantsOf(target.id)).toEqual([{ lang: "deDE", capability: "edit", teamKind: "ai" }]);
  });

  it("lets a site owner appoint, and a language admin not dismiss", async () => {
    who.viewer = { role: "admin", grants: [] };
    expect((await put(["text"])).status).toBe(200);
    who.viewer = { role: null, grants: [{ lang: "deDE", capability: "admin" }] };
    expect((await remove("text")).status).toBe(403);
    expect(await grantsOf(target.id)).toContainEqual({ lang: "deDE", capability: "text" });
  });

  it("refuses a language admin their own admin, and lets a site owner take it", async () => {
    expect((await remove("admin", granter.id)).status).toBe(403);
    who.viewer = { role: "admin", grants: [] };
    expect((await remove("admin", granter.id)).status).toBe(200);
  });

  it("lets the admin of a textByTeam language appoint and dismiss text there, not elsewhere", async () => {
    who.viewer = {
      role: null,
      grants: [{ lang: "xqGR", capability: "admin" }, { lang: "deDE", capability: "admin" }],
    };
    const team = await newTeamIn("xqGR", true);
    try {
      await addMember(team, granter.id, "xqGR", "admin");
      expect((await put(["text"], "xqGR")).status).toBe(200);
      const rows = await asSystem.query(`select 1 from "language_grant" where "userId" = $1 and "lang" = 'xqGR'`, [target.id]);
      expect(rows.rowCount).toBe(1);
      expect((await remove("text", target.id, "xqGR")).status).toBe(200);
      expect((await put(["text"], "deDE")).status).toBe(403);
    } finally {
      await dropTeam(team);
    }
  });

  it("gives and invites nothing for an admin removed after their grants were read, in a language with one team", async () => {
    await asSystem.query(`delete from "team_member" where "userId" = any($1)`, [[granter.id, target.id]]);
    const stranger = `removed-${granter.id}@example.invalid`;
    const invite = PUT(
      new Request("https://example.com/api/grants", {
        method: "PUT",
        body: JSON.stringify({ email: stranger, lang: "deDE", capabilities: ["record"] }),
      }),
    );
    expect((await invite).status).toBe(403);
    expect(sent).toHaveLength(0);
    expect((await put(["record"])).status).toBe(403);
    expect(await systemRows(`select 1 from "team_member" where "userId" = $1`, [target.id])).toEqual([]);
  });

  describe("an address with no account", () => {
    const stranger = `nobody-${Math.random().toString(36).slice(2, 10)}@example.invalid`;
    const putTo = (to: string, capabilities: string[]) =>
      PUT(
        new Request("https://example.com/api/grants", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: to, lang: "deDE", capabilities }),
        }),
      );

    it("sends an invite, once", async () => {
      const response = await putTo(stranger, ["edit", "record"]);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.invited).toBe(true);
      expect(body.invites).toContainEqual(
        expect.objectContaining({ email: stranger, capabilities: ["edit", "record"] }),
      );
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(stranger);
      expect(sent[0].args.url).toContain("/api/invites/open?token=");
      await expect(lookupInvite(sent[0].args.url.split("token=")[1])).resolves.toMatchObject({ state: "pending" });
      const log = await asSystem.query(`select 1 from "activity" where "kind" = 'invite.sent' and "actorId" = $1`, [granter.id]);
      expect(log.rowCount).toBe(1);

      expect((await putTo(stranger, ["edit"])).status).toBe(409);
    });

    it("creates no invite when its email cannot be sent", async () => {
      const to = `undelivered-${stranger}`;
      mail.delivers = false;
      try {
        const response = await putTo(to, ["edit"]);
        expect(response.status).toBe(UPSTREAM_FAILED);
        expect((await response.json()).error).toBe("The email could not be sent; try again later.");
      } finally {
        mail.delivers = true;
      }
      expect(sent).toHaveLength(1);
      const rows = await asSystem.query(`select 1 from "invite" where "email" = $1`, [to]);
      expect(rows.rowCount).toBe(0);
    });

    it("refuses text to a language admin, and sends nothing", async () => {
      expect((await putTo(`other-${stranger}`, ["text"])).status).toBe(403);
      expect(sent).toHaveLength(0);
    });

    it("grants directly to an existing account, whatever the case", async () => {
      const response = await putTo(email().toUpperCase(), ["edit"]);
      expect(response.status).toBe(200);
      expect((await response.json()).invited).toBe(false);
      expect(sent).toHaveLength(0);
      expect(await grantsOf(target.id)).toContainEqual({ lang: "deDE", capability: "edit", teamKind: "ai" });
    });

    it("revokes an open invite for an address that has an account, as it grants", async () => {
      const { invite } = await createInvite({
        email: email(),
        lang: "deDE",
        capabilities: ["edit"],
        invitedBy: granter.id,
        limited: false,
        team: await plainTeam("deDE"),
      });
      expect((await putTo(email(), ["edit"])).status).toBe(200);
      expect(await openInvite(invite.id)).toBeNull();
      const log = await asSystem.query(
        `select "actorId" from "activity" where "kind" = 'invite.revoked' and "subject" = $1`,
        [invite.id],
      );
      expect(log.rows).toEqual([{ actorId: granter.id }]);
    });

    it("leaves an invite open while the grants do not cover all it names, and revokes it once they do", async () => {
      const { invite } = await createInvite({
        email: email(),
        lang: "deDE",
        capabilities: ["edit", "regenerate"],
        invitedBy: granter.id,
        limited: false,
        team: await plainTeam("deDE"),
      });
      expect((await putTo(email(), ["edit"])).status).toBe(200);
      expect(await openInvite(invite.id)).not.toBeNull();
      expect((await putTo(email(), ["regenerate"])).status).toBe(200);
      expect(await openInvite(invite.id)).toBeNull();
    });

    it("refuses what is not an address", async () => {
      expect((await putTo("not an address", ["edit"])).status).toBe(400);
    });
  });
});

describe("/api/grants in a language with two teams", () => {
  let lang: string;
  let teamA: string;
  let teamB: string;
  let w: Awaited<ReturnType<typeof testUser>>;
  let v: Awaited<ReturnType<typeof testUser>>;
  let fresh: Awaited<ReturnType<typeof testUser>>;

  const putFor = (to: string, capabilities: string[]) =>
    PUT(
      new Request("https://example.com/api/grants", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: to, lang, capabilities }),
      }),
    );

  beforeEach(async () => {
    lang = await uniqueLang({ textByTeam: true });
    w = await testUser("test-grants-route-w");
    v = await testUser("test-grants-route-v");
    fresh = await testUser("test-grants-route-fresh");
    teamA = await newTeamIn(lang, true, "grants-route-a");
    teamB = await newTeamIn(lang, false, "grants-route-b");
    await addMember(teamB, w.id, lang, "admin");
    await addMember(teamA, v.id, lang, "regenerate");
    who.id = w.id;
    who.viewer = { role: null, grants: [{ lang, capability: "admin" }] };
  });

  afterEach(async () => {
    who.id = granter.id;
    page.path = null;
    for (const team of [teamA, teamB]) {
      await asSystem.query(`delete from "activity" where "teamId" = $1`, [team]);
      await dropTeam(team);
    }
    await dropLang(lang);
    forgetTeams();
    for (const user of [w, v, fresh]) await user.cleanup();
  });

  it("lists none of the other team's rows to a team's admin", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const { grants } = (await response.json()) as { grants: { userId: string }[] };
    expect(grants.map((grant) => grant.userId)).toEqual([w.id]);
  });

  it("refuses to grant somebody in the other team, with the reason", async () => {
    const response = await putFor(`${v.id}@example.invalid`, ["record"]);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe(
      "That person already works on Xq in another team; one person works in one team per language.",
    );
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [v.id])).toEqual([
      { teamId: teamA },
    ]);
  });

  it("refuses to remove the other team's row, and leaves it", async () => {
    const params = new URLSearchParams({ userId: v.id, lang, capability: "regenerate" });
    const response = await DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }));
    expect(response.status).toBe(403);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [v.id])).toEqual([
      { teamId: teamA },
    ]);
  });

  it("removes nothing for an admin whose own team was taken away after their grants were read", async () => {
    await asSystem.query(`delete from "team_member" where "userId" = $1`, [w.id]);
    const params = new URLSearchParams({ userId: v.id, lang, capability: "regenerate" });
    const response = await DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }));
    expect(response.status).toBe(403);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [v.id])).toEqual([
      { teamId: teamA },
    ]);
  });

  it("gives nothing, and takes no text, for an admin removed after their grants were read", async () => {
    expect((await putFor(`${fresh.id}@example.invalid`, ["text"])).status).toBe(200);
    await asSystem.query(`delete from "team_member" where "userId" = $1`, [w.id]);

    expect((await putFor(`${fresh.id}@example.invalid`, ["record"])).status).toBe(403);
    const params = new URLSearchParams({ userId: fresh.id, lang, capability: "text" });
    const response = await DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }));
    expect(response.status).toBe(403);
    expect(await systemRows(`select "lang" from "language_grant" where "userId" = $1`, [fresh.id])).toEqual([{ lang }]);
  });

  it("lets the admin of a team without plain packs appoint text where the language's teams do", async () => {
    expect((await putFor(`${fresh.id}@example.invalid`, ["text"])).status).toBe(200);
    expect(await systemRows(`select "lang" from "language_grant" where "userId" = $1`, [fresh.id])).toEqual([{ lang }]);
  });

  it("puts a site owner's grant to a member of a team in that team", async () => {
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
    expect((await putFor(`${w.id}@example.invalid`, ["record"])).status).toBe(200);
    expect(
      await systemRows(`select "teamId", "capability" from "team_member" where "userId" = $1 order by "capability"`, [
        w.id,
      ]),
    ).toEqual([
      { teamId: teamB, capability: "admin" },
      { teamId: teamB, capability: "record" },
    ]);
  });

  it("gives text for the game of the page a site owner is on, whichever team the person is in", async () => {
    await setTeamGame(teamB, "retail");
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
    const holds = async (game: Game) =>
      (await systemRows(`select 1 from ${tableOf(game, "language_grant")} where "userId" = $1`, [v.id])).length;
    const [{ slug }] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [teamB]);
    page.path = `/${slug}/${lang}/admin`;
    expect((await putFor(`${v.id}@example.invalid`, ["text"])).status).toBe(200);
    expect([await holds("classic"), await holds("retail")]).toEqual([0, 1]);

    expect((await remove("text", v.id, lang)).status).toBe(200);
    expect([await holds("classic"), await holds("retail")]).toEqual([0, 0]);
  });

  const siteGive = (userId: string, games: string[]) =>
    PUT(
      new Request("https://example.com/api/grants?site=1", {
        method: "PUT",
        body: JSON.stringify({ email: `${userId}@example.invalid`, lang, capabilities: ["text"], games }),
      }),
    );
  const siteTake = (userId: string, game: string) =>
    DELETE(
      new Request(
        `https://example.com/api/grants?${new URLSearchParams({ userId, lang, capability: "text", game, site: "1" })}`,
        { method: "DELETE" },
      ),
    );

  it("gives and takes text for the games the Users page names, and answers with every team's grants", async () => {
    await setTeamGame(teamB, "retail");
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
    const textOf = async (response: Response) => {
      expect(response.status).toBe(200);
      const { grants } = (await response.json()) as { grants: { userId: string; lang: string; capability: string; game: string }[] };
      const here = grants.filter((grant) => grant.lang === lang);
      expect(here.map((grant) => grant.userId)).toContain(w.id);
      return here.filter((grant) => grant.userId === v.id && grant.capability === "text").map((grant) => grant.game);
    };
    expect(await textOf(await siteGive(v.id, ["retail"]))).toEqual(["retail"]);
    expect(await textOf(await siteTake(v.id, "retail"))).toEqual([]);
    expect(await textOf(await siteGive(v.id, ["classic", "retail"]))).toEqual(["classic", "retail"]);
    expect(await textOf(await siteTake(v.id, "retail"))).toEqual(["classic"]);
  });

  it("refuses the Users page's requests to anybody but a site owner, and text of no game", async () => {
    expect([(await siteGive(fresh.id, ["retail"])).status, (await siteTake(fresh.id, "retail")).status]).toEqual([403, 403]);
    who.viewer = { role: "admin", grants: [] };
    expect([(await siteGive(fresh.id, ["tbc"])).status, (await siteTake(fresh.id, "tbc")).status]).toEqual([400, 400]);
    expect((await siteGive(fresh.id, [])).status).toBe(400);
  });

  it("files a site owner's removal of a team's row under that team", async () => {
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
    const params = new URLSearchParams({ userId: w.id, lang, capability: "admin" });
    const response = await DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }));
    expect(response.status).toBe(200);
    expect(
      await systemRows(`select "teamId" from "activity" where "kind" = 'grant.removed' and "subject" = $1`, [w.id]),
    ).toEqual([{ teamId: teamB }]);
  });

  it("puts a site owner's grant to somebody new in the first team, which they act in with no choice", async () => {
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
    expect((await putFor(`${fresh.id}@example.invalid`, ["edit"])).status).toBe(200);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [fresh.id])).toEqual([
      { teamId: teamA },
    ]);
  });

  it("sends no invite into a team being deleted, saying why", async () => {
    await asSystem.query(`update "team" set "deletingAt" = now() where "id" = $1`, [teamB]);
    const to = `deleting-${fresh.id}@example.invalid`;
    const response = await putFor(to, ["edit"]);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatch(/^grants-route-b-.+ is being deleted; it can make nothing more\.$/);
    expect(await systemRows(`select 1 from "invite" where "email" = $1`, [to])).toHaveLength(0);
    expect(sent.filter((mail) => mail.to === to)).toHaveLength(0);
  });

  it("stores each team's own for its invite", async () => {
    const invited = async (inviter: { id: string }, to: string) => {
      who.id = inviter.id;
      who.viewer = { role: null, grants: [{ lang, capability: "admin" }] };
      expect((await putFor(to, ["edit"])).status).toBe(200);
      return systemRows<{ joinTeamId: string | null }>(`select "joinTeamId" from "invite" where "email" = $1`, [to]);
    };
    await asSystem.query(`delete from "team_member" where "userId" = $1`, [v.id]);
    await addMember(teamA, v.id, lang, "admin");
    const toA = `a-${fresh.id}@example.invalid`;
    const toB = `b-${fresh.id}@example.invalid`;
    expect(await invited(v, toA)).toEqual([{ joinTeamId: teamA }]);
    expect(await invited(w, toB)).toEqual([{ joinTeamId: teamB }]);
  });

  it("puts a grant to somebody new in the team the site owner is a member of", async () => {
    who.viewer = { role: "admin", grants: [] };
    expect((await putFor(`${fresh.id}@example.invalid`, ["edit"])).status).toBe(200);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [fresh.id])).toEqual([
      { teamId: teamB },
    ]);
  });

  it("puts a grant to somebody new in the team the site owner picked, not the one they are in", async () => {
    who.viewer = { role: "admin", grants: [] };
    const [{ slug }] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [teamA]);
    page.path = `/${slug}/${lang}/admin`;
    expect((await putFor(`${fresh.id}@example.invalid`, ["edit"])).status).toBe(200);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1`, [fresh.id])).toEqual([
      { teamId: teamA },
    ]);
  });
});

describe("/api/grants across team kinds", () => {
  let lang: string;
  let ai: string;
  let va: string;
  let inAi: Awaited<ReturnType<typeof testUser>>;
  let inVa: Awaited<ReturnType<typeof testUser>>;

  const slugOf = async (team: string) =>
    (await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [team]))[0].slug;
  const putFor = (user: { id: string }, capability: string) =>
    PUT(
      new Request("https://example.com/api/grants", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: `${user.id}@example.invalid`, lang, capabilities: [capability] }),
      }),
    );

  beforeEach(async () => {
    lang = await uniqueLang();
    inAi = await testUser("test-grants-kind-ai");
    inVa = await testUser("test-grants-kind-va");
    ai = await newTeamIn(lang, true, "grants-kind-ai");
    va = await newTeamIn(lang, false, "grants-kind-va", "va");
    await addMember(ai, inAi.id, lang, "edit");
    await addMember(va, inVa.id, lang, "edit");
    who.id = granter.id;
    who.viewer = { role: "admin", grants: [] };
  });

  afterEach(async () => {
    page.path = null;
    for (const team of [ai, va]) {
      await asSystem.query(`delete from "activity" where "teamId" = $1`, [team]);
      await dropTeam(team);
    }
    await dropLang(lang);
    forgetTeams();
    for (const user of [inAi, inVa]) await user.cleanup();
  });

  it("refuses regenerate for a voice actor, whichever team the site owner acts in", async () => {
    page.path = `/${await slugOf(ai)}/${lang}/admin`;
    expect((await putFor(inVa, "regenerate")).status).toBe(403);
    expect(await systemRows(`select 1 from "team_member" where "userId" = $1 and "capability" = 'regenerate'`, [inVa.id])).toEqual([]);
  });

  it("gives an AI team's member regenerate while the site owner acts in a voice actor team", async () => {
    page.path = `/${await slugOf(va)}/${lang}/admin`;
    expect((await putFor(inAi, "regenerate")).status).toBe(200);
    expect(await systemRows(`select "teamId" from "team_member" where "userId" = $1 and "capability" = 'regenerate'`, [inAi.id])).toEqual([{ teamId: ai }]);
  });

  it("takes regenerate from an AI team's member while the site owner acts in a voice actor team", async () => {
    await addMember(ai, inAi.id, lang, "regenerate");
    page.path = `/${await slugOf(va)}/${lang}/admin`;
    const params = new URLSearchParams({ userId: inAi.id, lang, capability: "regenerate" });
    expect((await DELETE(new Request(`https://example.com/api/grants?${params}`, { method: "DELETE" }))).status).toBe(200);
  });
});
