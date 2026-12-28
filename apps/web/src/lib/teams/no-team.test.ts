/**
 * The generation routes answer somebody removed from their team after their grants were read with
 * a 403 the page can show. The session and its grants are mocked; the teams and rows are real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

const viewer = vi.hoisted(() => ({ role: null, grants: [{ lang: "enUS", capability: "configure" }] }));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: "test-no-team", role: null } }) }));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => viewer,
}));
vi.mock("@/lib/api-key", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-key")>()),
  readApiKey: async () => "test-key",
}));

import { POST, PUT } from "@/app/api/generation/lexicon/route";
import { PATCH } from "@/app/api/generation/settings/race-tags/route";
import { closeDb } from "@/lib/db";

import { refusingNoTeam } from "./no-team";
import { dropTeam, newTeamIn } from "./testing";

let second: string;
beforeEach(async () => {
  second = await newTeamIn("enUS", false);
});
afterEach(() => dropTeam(second));
afterAll(closeDb);

const send = (method: string, body?: unknown) =>
  new Request("https://example.com/api/generation?lang=enUS", { method, body: JSON.stringify(body) });

it.each([
  ["an accent tag", () => PATCH(send("PATCH", { raceTags: { dwarf: "[gruff]" } }))],
  ["a lexicon", () => PUT(send("PUT", [{ grapheme: "Ysera", ipa: "ɪˈsɛɹə", confidence: "high" }]))],
  ["a lexicon's upload", () => POST(send("POST"))],
])("refuses %s with a reason", async (_, call) => {
  const response = await call();
  expect(response.status).toBe(403);
  expect((await response.json()).error).toBe("You work in no English team.");
});

it("throws every other error on", async () => {
  await expect(refusingNoTeam(() => Promise.reject(new Error("broken")))).rejects.toThrow("broken");
});
