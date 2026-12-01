import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Grant } from "@/lib/permissions";

let session: { user: { id: string; role: string } } | null = null;
let grants: Grant[] = [];

vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/grants/store", () => ({
  viewerOf: async (s: typeof session) => (s ? { role: s.user.role, grants } : null),
}));
// A request for /quests?q=1 with no team in its address: the core team's.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-spoken-rest": "/quests?q=1" }) }));
// Every team visible and nobody in one, so only the language decides.
const own = vi.hoisted(() => ({ place: undefined as { lang: string; team: string | null } | undefined }));
vi.mock("@/lib/teams/viewing", () => ({ maySeeTeam: async () => true, ownPlace: async () => own.place }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { explorerLang, requireBackstage } = await import("./backstage");

beforeEach(() => {
  session = null;
  grants = [];
  own.place = undefined;
});

describe("explorerLang", () => {
  const ask = (lang: string) => explorerLang(new Request(`http://x/api/quests/search?lang=${lang}`));

  it("asks somebody signed out to sign in", async () => {
    expect((await ask("deDE")).denied?.status).toBe(401);
  });

  it("refuses a member with no grant", async () => {
    session = { user: { id: "u", role: "member" } };
    expect((await ask("deDE")).denied?.status).toBe(403);
  });

  it("refuses a maintainer another language", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "deDE", capability: "edit" }];
    expect((await ask("enUS")).denied?.status).toBe(403);
  });

  it("lets in a voice actor and a maintainer of their language, and an admin", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "deDE", capability: "record" }];
    expect(await ask("deDE")).toEqual({ lang: "deDE", denied: null });
    grants = [{ lang: "frFR", capability: "text" }];
    expect(await ask("frFR")).toEqual({ lang: "frFR", denied: null });
    session = { user: { id: "u", role: "admin" } };
    grants = [];
    expect(await ask("deDE")).toEqual({ lang: "deDE", denied: null });
  });
});

describe("requireBackstage", () => {
  it("sends somebody to a language they work in from one they do not", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "deDE", capability: "edit" }];
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /deDE/quests?q=1");
    await expect(requireBackstage("deDE")).resolves.toBeUndefined();
  });

  it("never sends somebody to a team of a language they hold no grant in", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "deDE", capability: "text" }];
    // A team being deleted still lists them, though their grants there are gone.
    own.place = { lang: "frFR", team: "leaving" };
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /deDE/quests?q=1");
  });

  it("lets a site admin into every language", async () => {
    session = { user: { id: "u", role: "admin" } };
    await expect(requireBackstage("frFR")).resolves.toBeUndefined();
  });

  it("sends somebody signed out to sign in, and a member to their profile", async () => {
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /login");
    session = { user: { id: "u", role: "member" } };
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /profile");
    grants = [{ lang: "enUS", capability: "edit" }];
    await expect(requireBackstage("enUS")).resolves.toBeUndefined();
  });
});
