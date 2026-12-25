import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Grant } from "@/lib/permissions";

let session: { user: { id: string; role: string } } | null = null;
let grants: Grant[] = [];

vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/grants/store", () => ({
  viewerOf: async (s: typeof session) => (s ? { role: s.user.role, grants } : null),
}));
// A request with no team in its address: the core team's.
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-spoken-rest": "/frFR/quests?q=wolf" }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));

const { backstageDenied, featureDenied, requireBackstage, requireFeature } = await import("./backstage");

beforeEach(() => {
  session = null;
  grants = [];
});

describe("backstageDenied", () => {
  it("asks somebody signed out to sign in", async () => {
    expect((await backstageDenied())?.status).toBe(401);
  });

  it("refuses a member with no grant", async () => {
    session = { user: { id: "u", role: "member" } };
    expect((await backstageDenied())?.status).toBe(403);
  });

  it("lets in a voice actor, a maintainer of any language, and an admin", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "deDE", capability: "record" }];
    expect(await backstageDenied()).toBeNull();
    grants = [{ lang: "frFR", capability: "text" }];
    expect(await backstageDenied()).toBeNull();
    session = { user: { id: "u", role: "admin" } };
    grants = [];
    expect(await backstageDenied()).toBeNull();
  });
});

describe("requireBackstage", () => {
  it("sends somebody signed out to sign in, and a member to their profile", async () => {
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /login?next=%2Fquests%3Fq%3Dwolf");
    session = { user: { id: "u", role: "member" } };
    await expect(requireBackstage("enUS")).rejects.toThrow("redirect /profile");
    grants = [{ lang: "enUS", capability: "edit" }];
    await expect(requireBackstage("enUS")).resolves.toBeUndefined();
  });
});

describe("an unreleased feature", () => {
  it("is refused to a maintainer and open to a site admin", async () => {
    session = { user: { id: "u", role: "member" } };
    grants = [{ lang: "enUS", capability: "admin" }];
    expect((await featureDenied("barks"))?.status).toBe(403);
    await expect(requireFeature("barks")).rejects.toThrow("not found");
    session = { user: { id: "u", role: "admin" } };
    expect(await featureDenied("barks")).toBeNull();
    await expect(requireFeature("barks")).resolves.toBeUndefined();
  });
});
