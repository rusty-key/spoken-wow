/** Every route that reads, edits or voices a bark refuses a maintainer while barks are unreleased. */
import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";

const session = { user: { id: "u", role: "member" } };
vi.mock("@/lib/session", () => ({ currentSession: async () => session }));
vi.mock("@/lib/grants/store", async (original) => ({
  ...(await original<object>()),
  viewerOf: async () => ({ role: "member", grants: [{ lang: "enUS", capability: "admin" }] }),
}));
vi.mock("@/lib/generation/authz", () => ({
  requireIn: async () => ({ lang: "enUS", session, denied: null }),
  requireSpeaker: async () => ({ provider: "elevenlabs", speaker: {}, denied: null }),
  requireSpeakerToKeep: async () => ({ provider: "elevenlabs", speaker: {}, denied: null }),
}));
vi.mock("@/lib/generation/boot", () => ({ ensureQueueRunning: () => {} }));

import { POST as voice } from "@/app/api/quests/regenerate/route";
import { POST as queue } from "@/app/api/regenerate/queue/route";

import { GET as search } from "./search/route";
import { GET as history, POST as restore, PUT as save } from "./text/route";

const LINE = "n:1:orc-female";

function sent(method: string, body?: object): NextRequest {
  return new NextRequest("http://test/?lang=enUS", { method, body: body && JSON.stringify(body) });
}

it.each([
  ["search", () => search(sent("GET"))],
  ["history", () => history(sent("GET"))],
  ["save", () => save(sent("PUT", { lineId: LINE, text: "Hail." }))],
  ["restore", () => restore(sent("POST", { lineId: LINE, version: 1 }))],
  ["voice one", () => voice(sent("POST", { lineId: LINE }))],
  ["voice many", () => queue(sent("POST", { source: "quests", lineIds: [LINE] }))],
])("%s", async (_name, call) => {
  expect((await call()).status).toBe(403);
});
