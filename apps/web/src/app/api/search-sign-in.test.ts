/** A signed-out caller learns nothing of which languages exist, a switched-off one included. */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/session", () => ({ currentSession: async () => null }));

const ROUTES = {
  quests: () => import("./quests/search/route"),
  "quests lines": () => import("./quests/search/lines/route"),
  places: () => import("./places/search/route"),
  bosses: () => import("./bosses/search/route"),
  readables: () => import("./readables/search/route"),
};

describe("the explorers' search routes, signed out", () => {
  it.each(Object.entries(ROUTES))("ask %s's caller to sign in before reading the language", async (_, load) => {
    const { GET } = await load();
    const response = await GET(new NextRequest("http://x/api/search?lang=xxXX"));
    expect(response.status).toBe(401);
  });
});
