/**
 * Every route an explorer reads from is closed to somebody signed out and to a member with no
 * grant, with the real gate in place. A route added to an explorer belongs in ROUTES.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let session: { user: { id: string; role: string } } | null = null;

vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/grants/store", () => ({
  viewerOf: async (s: typeof session) => (s ? { role: s.user.role, grants: [] } : null),
}));

const ROUTES = {
  "/api/quests/search": () => import("./quests/search/route"),
  "/api/quests/search/lines": () => import("./quests/search/lines/route"),
  "/api/places/search": () => import("./places/search/route"),
  "/api/readables/search": () => import("./readables/search/route"),
  "/api/bosses/search": () => import("./bosses/search/route"),
};

beforeEach(() => {
  session = null;
});

describe.each(Object.entries(ROUTES))("GET %s", (path, load) => {
  async function status() {
    const { NextRequest } = await import("next/server");
    const { GET } = await load();
    return (await GET(new NextRequest(`http://localhost${path}`))).status;
  }

  it("asks somebody signed out to sign in", async () => {
    expect(await status()).toBe(401);
  });

  it("refuses a member with no grant", async () => {
    session = { user: { id: "u", role: "member" } };
    expect(await status()).toBe(403);
  });
});
