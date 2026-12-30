/** Queueing stories through a token. The queue's writes and the speaker are mocked. Needs DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { addGrants } from "@/lib/grants/store";

const mocks = vi.hoisted(() => ({
  createBatch: vi.fn(async (..._args: unknown[]) => "batch-1"),
  enqueue: vi.fn(async (_batch: string, jobs: unknown[], ..._rest: unknown[]) => ({ queued: jobs.length, skipped: 0 })),
}));
vi.mock("@/lib/generation/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/queue")>()),
  createBatch: mocks.createBatch,
  enqueue: mocks.enqueue,
}));
vi.mock("@/lib/generation/authz", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/authz")>()),
  requireSpeaker: async () => ({ provider: "elevenlabs", denied: null }),
}));
vi.mock("@/lib/generation/voice-ready", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/voice-ready")>()),
  knownRoster: async () => null,
}));
vi.mock("@/lib/generation/boot", () => ({ ensureQueueRunning: () => {}, queueWorker: () => null }));
vi.mock("@/lib/activity/store", () => ({ recordActivity: async () => {}, recordActivities: async () => {} }));

import { saveStory } from "@/lib/stories/store";
import { newStoryId, removeStories, storyInput } from "@/lib/stories/testing";
import { asSystem, testUser } from "@/lib/teams/testing";
import { mintToken } from "@/lib/text-api/testing";

import { POST } from "./route";

const cleanups: (() => Promise<void>)[] = [];
let generate: string;
let read: string;
/** Of somebody who may voice English, and may not see stories yet. */
let outsider: string;
let id: string;
let line: string;

beforeAll(async () => {
  const owner = await testUser("test-stories-generate");
  const member = await testUser("test-stories-voicer");
  cleanups.push(owner.cleanup, member.cleanup);
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [owner.id]);
  await addGrants(member.id, "enUS", ["regenerate"], owner.id);
  generate = await mintToken(owner.id, "enUS", "none", true);
  read = await mintToken(owner.id, "enUS", "read", false);
  outsider = await mintToken(member.id, "enUS", "none", true);
  id = newStoryId();
  const { story } = await saveStory({ id, input: { ...storyInput("One.", "Two."), teller: "horde" }, expectedVersion: null, note: null, by: owner.id, origin: "edited" });
  line = `st:${id}:${story.doc.parts[0].lines[0].id}`;
});
beforeEach(() => {
  vi.clearAllMocks();
});
afterAll(async () => {
  await removeStories();
  for (const cleanup of cleanups) await cleanup();
  await closeDb();
});

const post = (body: unknown, token = generate) =>
  POST(
    new Request("https://example.com/api/v1/stories/generate", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/v1/stories/generate", () => {
  it("queues a line for the tellers named", async () => {
    const response = await post({ items: [{ id: line }, { id: "no-such-story" }], tellers: ["orc-male"], label: "x" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ batchId: "batch-1", queued: 1, matched: 1, unknown: ["no-such-story"] });
    expect(mocks.enqueue.mock.calls[0][1]).toEqual([expect.objectContaining({ lineId: `${line}:orc-male` })]);
  });

  it("prices a dry run and queues nothing", async () => {
    const body = await (await post({ items: [{ id }], dryRun: true })).json();
    expect(body).toMatchObject({ dryRun: true, matched: 16 });
    expect(body.files).toBeGreaterThan(0);
    expect(mocks.createBatch).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { items: [] },
    { items: ["x"] },
    { items: [{ id: "a", variant: "m" }] },
    { items: [{ id: "a" }], tellers: ["orc"] },
    { items: [{ id: "a" }], only: "stale" },
    { items: [{ id: "a" }], dryRun: "yes" },
    { items: [{ id: "a" }], filters: "" },
  ])("400s %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("refuses a read token, and hides stories from who may not see them", async () => {
    expect((await post({ items: [{ id }] }, read)).status).toBe(403);
    expect((await post({ items: [{ id }] }, outsider)).status).toBe(404);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});
