import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";

let session: { user: { id: string; role: string } } | null = null;
vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/names/speakers", () => ({
  searchSpeakers: async (_game: string, q: string) => [{ npcKind: "gameobject", npcId: 175084, npcName: q }],
}));

import { GET } from "./route";

const get = () => GET(new NextRequest("http://localhost/api/contributions/npc-search?q=Sparklematic"));

beforeEach(() => {
  session = null;
});

it("refuses anybody but the global admin", async () => {
  expect((await get()).status).toBe(403);
  session = { user: { id: "u", role: "member" } };
  expect((await get()).status).toBe(403);
});

it("answers the admin's search", async () => {
  session = { user: { id: "a", role: "admin" } };
  const response = await get();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ matches: [{ npcKind: "gameobject", npcId: 175084, npcName: "Sparklematic" }] });
});
