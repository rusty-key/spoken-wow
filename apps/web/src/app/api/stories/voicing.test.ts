/** The site's routes that voice and play stories. The speaker and the queue are mocked: nothing reaches a provider. Needs DATABASE_URL. */
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { memoryBlobs, useArchiveForTests } from "@/lib/blobs/store";
import { closeDb } from "@/lib/db";
import { addGrants } from "@/lib/grants/store";
import { saveStory } from "@/lib/stories/store";
import { newStoryId, removeStories, storyInput } from "@/lib/stories/testing";
import type { Clip } from "@/lib/stories/types";
import { teamOf } from "@/lib/teams/store";
import { asSystem, testUser } from "@/lib/teams/testing";

type Viewer = { user: { id: string; role: string | null } };
const mocks = vi.hoisted(() => ({
  released: false,
  viewer: null as Viewer | null,
  enqueue: vi.fn(async (_batch: string, jobs: unknown[], ..._rest: unknown[]) => ({ queued: jobs.length, skipped: 0 })),
  regenerate: vi.fn(async (..._args: unknown[]) => ({ ok: true, version: 1 })),
}));
vi.mock("@/lib/session", () => ({ currentSession: async () => mocks.viewer }));
vi.mock("@/lib/features", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/features")>();
  return { ...real, seesFeature: (...args: Parameters<typeof real.seesFeature>) => mocks.released || real.seesFeature(...args) };
});
vi.mock("@/lib/generation/authz", async (importOriginal) => {
  const speaker = async () => ({ provider: "elevenlabs", speaker: {}, denied: null });
  return { ...(await importOriginal<typeof import("@/lib/generation/authz")>()), requireSpeaker: speaker, requireSpeakerToKeep: speaker };
});
vi.mock("@/lib/generation/voice-ready", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/voice-ready")>()),
  knownRoster: async () => null,
}));
vi.mock("@/lib/generation/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/generation/queue")>()),
  createBatch: async () => "batch-1",
  enqueue: mocks.enqueue,
}));
vi.mock("@/lib/generation/boot", () => ({ ensureQueueRunning: () => {}, queueWorker: () => null }));
vi.mock("@/lib/stories/regenerate", () => ({ regenerateStoryClip: mocks.regenerate }));

import { POST as dirty } from "@/app/api/dirty/route";
import { POST as queue } from "@/app/api/regenerate/queue/route";
import { GET as takeAudio } from "@/app/api/takes/audio/route";
import { POST as restoreTake } from "@/app/api/takes/restore/route";
import { GET as takes } from "@/app/api/takes/route";

import { GET as clips } from "./[id]/clips/route";
import { GET as audio } from "./audio/[...path]/route";
import { POST as regenerate } from "./regenerate/route";
import { POST as voicing } from "./voicing/route";

const cleanups: (() => Promise<void>)[] = [];
let admin: Viewer;
/** Holds regenerate in English, and nothing else. */
let voicer: Viewer;
let writer: Viewer;
/** A story writer who may voice too. */
let both: Viewer;
let id: string;
let file: string;

beforeAll(async () => {
  const people = await Promise.all(["admin", "voicer", "writer", "both"].map((name) => testUser(`test-stories-${name}`)));
  cleanups.push(...people.map((person) => person.cleanup));
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [people[0].id]);
  await addGrants(people[1].id, "enUS", ["regenerate"], people[0].id);
  await addGrants(people[2].id, "enUS", ["stories"], people[0].id);
  await addGrants(people[3].id, "enUS", ["stories", "regenerate"], people[0].id);
  admin = { user: { id: people[0].id, role: "admin" } };
  [voicer, writer, both] = people.slice(1).map((person) => ({ user: { id: person.id, role: null } }));
  id = newStoryId();
  const { story } = await saveStory({ id, input: { ...storyInput("One.", "Two."), teller: "horde" }, expectedVersion: null, note: null, by: people[0].id, origin: "edited" });
  file = `${id}/${story.doc.parts[0].lines[0].id}-orc-male`;
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.released = false;
  mocks.viewer = admin;
});
afterAll(async () => {
  await asSystem.query(`delete from "take_ack" where "source" = 'stories' and "file" = $1`, [file]);
  await removeStories();
  for (const cleanup of cleanups) await cleanup();
  await closeDb();
});

const sent = (method: string, body?: unknown, query = "") => new NextRequest(`https://example.com/api${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const lineId = () => `st:${file.replace("/", ":").replace("-orc-male", ":orc-male")}`;
const play = (path: string) => audio(sent("GET"), { params: Promise.resolve({ path: path.split("/") }) });

const voices: [string, () => Promise<Response>][] = [
  ["quote", () => voicing(sent("POST", { ids: [id] }))],
  ["voice one", () => regenerate(sent("POST", { lineId: lineId() }))],
  ["voice many", () => queue(sent("POST", { source: "stories", lineIds: [lineId()] }))],
  ["keep takes", () => dirty(sent("POST", { source: "stories", files: [file] }))],
  ["list takes", () => takes(sent("GET", undefined, `?source=stories&file=${file}`))],
];
const others: [string, () => Promise<Response>][] = [
  ["hear a take", () => takeAudio(sent("GET", undefined, `?source=stories&file=${file}&version=1`))],
  ["restore a take", () => restoreTake(sent("POST", { source: "stories", file, version: 1 }))],
  ["play", () => play(`${file}.mp3`)],
  ["clips", () => clips(sent("GET"), { params: Promise.resolve({ id }) })],
];

describe("who may use them", () => {
  it.each([...voices, ...others])("%s: 403 to who only regenerates, released or not", async (_name, call) => {
    mocks.viewer = voicer;
    expect((await call()).status).toBe(403);
    mocks.released = true;
    expect((await call()).status).toBe(403);
  });
  it.each(voices)("%s: for a story writer who holds regenerate", async (_name, call) => {
    mocks.viewer = writer;
    expect((await call()).status).toBe(403);
    expect(mocks.regenerate).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
    mocks.viewer = both;
    expect((await call()).status).toBe(200);
  });
  it("lets a story writer without regenerate hear the clips, and pick no take", async () => {
    mocks.viewer = writer;
    const status = async (name: string) => (await others.find(([each]) => each === name)![1]()).status;
    expect(await status("clips")).toBe(200);
    // Let in, and the clip has no take yet.
    expect(await status("play")).toBe(404);
    expect(await status("hear a take")).toBe(403);
    expect(await status("restore a take")).toBe(403);
  });
});

it("does not voice a clip a batch is about to", async () => {
  const team = await teamOf("enUS");
  const { rows } = await asSystem.query(`insert into "regeneration_batch" ("teamId", "createdBy", "label") values ($2, $1, 'x') returning "id"`, [admin.user.id, team]);
  try {
    await asSystem.query(
      `insert into "regeneration_job" ("teamId", "batchId", "source", "lang", "provider", "owner", "lineId", "file", "npcName", "preview", "characters")
       values ($5, $1, 'stories', 'enUS', 'elevenlabs', $2, $3, $4, '', '', 4)`,
      [rows[0].id, admin.user.id, lineId(), file, team],
    );
    expect((await regenerate(sent("POST", { lineId: lineId() }))).status).toBe(409);
    expect(mocks.regenerate).not.toHaveBeenCalled();
  } finally {
    await asSystem.query(`delete from "regeneration_batch" where "id" = $1`, [rows[0].id]);
  }
});

it("quotes the clips a story needs", async () => {
  const quote = await (await voicing(sent("POST", { ids: [id] }))).json();
  expect(quote.ids).toContain(lineId());
  expect(quote.characters).toBe(quote.ids.length * 4);
  expect(quote.matched).toBe(16);
  expect(quote.ids.length + (quote.skipped["no-voice"] ?? 0)).toBe(16);
});

it.each([{}, { ids: [] }, { ids: ["No Id"] }, { ids: ["a"], only: "some" }, { ids: ["a"], more: 1 }])("refuses to quote %j", async (body) => {
  expect((await voicing(sent("POST", body))).status).toBe(400);
});

it("queues the clips it is given, under their files", async () => {
  expect((await queue(sent("POST", { source: "stories", lineIds: [lineId()], label: "x" }))).status).toBe(200);
  expect(mocks.enqueue.mock.calls[0][1]).toEqual([expect.objectContaining({ lineId: lineId(), file })]);
});

it("passes on why one clip was not voiced", async () => {
  mocks.regenerate.mockResolvedValueOnce({ ok: false, failure: { message: "busy", kind: "rate-limit", fatal: false, status: 429 } } as never);
  const response = await regenerate(sent("POST", { lineId: lineId() }));
  expect([response.status, await response.json()]).toEqual([429, { error: "busy", kind: "rate-limit", fatal: false }]);
});

it("answers with each clip's state, without its text", async () => {
  const body = (await (await clips(sent("GET"), { params: Promise.resolve({ id }) })).json()) as { clips: Clip[] };
  expect(body.clips).toHaveLength(16);
  expect(body.clips[0]).toEqual({
    id: lineId(), line: file.split("/")[1].slice(0, 8), teller: "orc-male", file, state: "missing", dirty: false, version: null, takes: 0,
  });
  expect((await clips(sent("GET"), { params: Promise.resolve({ id: "Not An Id" }) })).status).toBe(404);
});

it.each(["../../etc/passwd", "no-such-story/aaaaaaaa-orc-male.mp3", "audio"])("plays nothing at %s", async (path) => {
  expect((await play(path)).status).toBe(404);
});

it("keeps an unreleased clip out of shared caches", async () => {
  const team = await teamOf("enUS");
  await asSystem.query(
    `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "sha256")
     values ($1, 'stories', 'enUS', $2, $3, 1, true, 'generated', 1, $4)`,
    [team, file, lineId(), "a".repeat(64)],
  );
  const restoreArchive = useArchiveForTests(memoryBlobs(), "r2");
  try {
    const hear = others.find(([name]) => name === "hear a take")![1];
    for (const response of [await play(`${file}.mp3`), await hear()]) {
      expect(response.status).toBe(302);
      expect(response.headers.get("Cache-Control")).toMatch(/^private, /);
    }
  } finally {
    restoreArchive();
    await asSystem.query(`delete from "take" where "source" = 'stories' and "file" = $1`, [file]);
  }
});
