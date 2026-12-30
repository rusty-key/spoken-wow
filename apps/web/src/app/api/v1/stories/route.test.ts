/** The story routes with real tokens. Needs DATABASE_URL and migrations through 0190. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Game } from "@/lib/game";
import { addGrants } from "@/lib/grants/store";
import type { Lang } from "@/lib/lang";
import { newStoryId, removeStories, storyInput } from "@/lib/stories/testing";
import { asSystem, testUser } from "@/lib/teams/testing";
import { createToken } from "@/lib/tokens/store";
import type { TokenAccess } from "@/lib/tokens/types";

let game: Game = "classic";
// English has one team on a test database, and other files are using it.
vi.mock("@/lib/teams/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/teams/store")>()),
  gameOf: async () => game,
}));

import { PATCH as editSection } from "../[section]/route";
import { GET as about } from "../route";
import { POST as archive } from "./[id]/archive/route";
import { POST as restore } from "./[id]/restore/route";
import { GET as one, PUT as put } from "./[id]/route";
import { GET as versions } from "./[id]/versions/route";
import { GET as list } from "./route";

const cleanups: (() => Promise<void>)[] = [];
let admin: string;
let reader: string;
let german: string;
let outsider: string;
let writer: string;

async function tokenOf(userId: string, access: TokenAccess = "write", lang: Lang = "enUS"): Promise<string> {
  const { token } = await createToken({
    userId,
    lang,
    access,
    generate: false,
    label: "agent",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  return token;
}

beforeAll(async () => {
  const owner = await testUser("test-stories-admin");
  const member = await testUser("test-stories-member");
  cleanups.push(owner.cleanup, member.cleanup);
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [owner.id]);
  await addGrants(member.id, "enUS", ["text"], owner.id);
  admin = await tokenOf(owner.id);
  reader = await tokenOf(owner.id, "read");
  german = await tokenOf(owner.id, "write", "deDE");
  outsider = await tokenOf(member.id);
  const author = await testUser("test-stories-author");
  cleanups.push(author.cleanup);
  await addGrants(author.id, "enUS", ["stories"], owner.id);
  writer = await tokenOf(author.id);
});

beforeEach(() => {
  game = "classic";
});

afterAll(async () => {
  await removeStories();
  for (const cleanup of cleanups) await cleanup();
  await closeDb();
});

type Sent = { auth?: string | null; body?: unknown; method?: string };

function request(path: string, { auth = admin, body, method = "GET" }: Sent = {}): Request {
  return new Request(`https://example.com/api/v1/stories${path}`, {
    method,
    headers: auth ? { authorization: `Bearer ${auth}` } : {},
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}
const at = (id: string) => ({ params: Promise.resolve({ id }) });

const listed = (query = "", auth?: string | null) => list(request(query, { auth }));
const read = (id: string, auth?: string | null, query = "") => one(request(`/${id}${query}`, { auth }), at(id));
const send = (id: string, body: unknown, auth?: string | null) =>
  put(request(`/${id}`, { auth, body, method: "PUT" }), at(id));
const history = (id: string, query = "", auth?: string | null) =>
  versions(request(`/${id}/versions${query}`, { auth }), at(id));
const back = (id: string, body: unknown, auth?: string | null) =>
  restore(request(`/${id}/restore`, { auth, body, method: "POST" }), at(id));
const shelve = (id: string, body: unknown, auth?: string | null) =>
  archive(request(`/${id}/archive`, { auth, body, method: "POST" }), at(id));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json();

const everyRoute: [string, (auth?: string | null) => Promise<Response>][] = [
  ["list", (auth) => listed("", auth)],
  ["read", (auth) => read("some-story", auth)],
  ["save", (auth) => send("some-story", { story: storyInput("Hello.") }, auth)],
  ["versions", (auth) => history("some-story", "", auth)],
  ["restore", (auth) => back("some-story", { version: 1 }, auth)],
  ["archive", (auth) => shelve("some-story", { archived: true }, auth)],
];
const writes = everyRoute.filter(([name]) => ["save", "restore", "archive"].includes(name));

describe("who may use the story routes", () => {
  it.each(everyRoute)("%s: 404 to a text maintainer while unreleased", async (_name, call) => {
    expect((await call(outsider)).status).toBe(404);
  });
  it.each(everyRoute)("%s: 401 with no token", async (_name, call) => {
    expect((await call(null)).status).toBe(401);
  });
  it.each(everyRoute)("%s: 400 for a language other than English", async (_name, call) => {
    expect((await call(german)).status).toBe(400);
  });
  it.each(everyRoute)("%s: 400 for a Retail team", async (_name, call) => {
    game = "retail";
    expect((await call()).status).toBe(400);
  });
  it.each(writes)("%s: 403 to a read-only token", async (_name, call) => {
    expect((await call(reader)).status).toBe(403);
  });
  it("lets a story writer in, and into no other section's text", async () => {
    expect((await listed("", writer)).status).toBe(200);
    expect((await send(newStoryId(), { story: storyInput("Hello.") }, writer)).status).toBe(201);
    const described = await json(await about(request("", { auth: writer })));
    expect(described.endpoints).toHaveProperty(["GET /api/v1/stories"]);
    expect(described.token.layers).toEqual({ original: false, override: false });
    const edit = request("", { auth: writer, method: "PATCH", body: { items: [{ id: "z:1411", text: "No." }] } });
    expect((await editSection(edit as never, { params: Promise.resolve({ section: "places" }) })).status).toBe(403);
  });
});

describe("saving a story", () => {
  it.each(["mankriks-wife", "old-hatreds"])("takes the sample %s as it is", async (name) => {
    const story = JSON.parse(readFileSync(join("scripts/fixtures/stories", `${name}.json`), "utf8"));
    const id = newStoryId();
    delete story.id;
    const created = await send(id, { story, note: "first" });
    expect(created.status).toBe(201);
    const body = await json(created);
    const lines = body.story.parts.flatMap((part: { lines: { id: string }[] }) => part.lines);
    expect(lines.every((line: { id: string }) => /^[a-z0-9]{8}$/.test(line.id))).toBe(true);
    expect(body).toMatchObject({ id, version: 1, wrote: true, added: lines.length, kept: 0, removed: 0 });

    const again = await send(id, { story, expectedVersion: 1 });
    expect(again.status).toBe(200);
    expect(await json(again)).toMatchObject({ version: 1, wrote: false, kept: lines.length, added: 0 });
  });

  it("answers a save that does not know the story exists with its version", async () => {
    const id = newStoryId();
    await send(id, { story: storyInput("One.") });
    const response = await send(id, { story: storyInput("Two.") });
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ currentVersion: 1 });
  });

  it("names the line that is wrong", async () => {
    const response = await send(newStoryId(), { story: storyInput("Fine.", "x".repeat(300)) });
    expect(response.status).toBe(422);
    expect((await json(response)).problems[0].path).toBe("parts[0].lines[1]");
  });

  it.each([
    ["a NUL character", "a\u0000b"],
    ["half a surrogate pair", "a\ud800b"],
  ])("refuses %s, which Postgres cannot store", async (_name, text) => {
    expect((await send(newStoryId(), { story: storyInput(text) })).status).toBe(422);
    expect((await send(newStoryId(), { story: { ...storyInput("Fine."), title: text } })).status).toBe(422);
    const sources = [{ title: "Wiki", url: `https://example.com/${text}` }];
    expect((await send(newStoryId(), { story: { ...storyInput("Fine."), sources } })).status).toBe(422);
    expect((await send(newStoryId(), { story: storyInput("Fine."), note: text })).status).toBe(400);
  });

  it.each([
    ["a body that is not JSON", "{"],
    ["a list", []],
    ["a body with no story", { note: "x" }],
    ["a misspelt field", { story: storyInput("One."), expectedversion: 1 }],
    ["a version that is no whole number", { story: storyInput("One."), expectedVersion: "1" }],
    ["a dryRun that is not true or false", { story: storyInput("One."), dryRun: "false" }],
  ])("400 on %s", async (_name, body) => {
    expect((await send(newStoryId(), body)).status).toBe(400);
  });

  it.each(["generate", "Not A Slug"])("400 on the id %s", async (id) => {
    expect((await send(id, { story: storyInput("One.") })).status).toBe(400);
  });

  it("413 on more than 256 KB", async () => {
    const story = { ...storyInput("One."), teaser: "x".repeat(256 * 1024) };
    expect((await send(newStoryId(), { story })).status).toBe(413);
  });

  it("a dry run answers and stores nothing", async () => {
    const id = newStoryId();
    const response = await send(id, { story: storyInput("One."), dryRun: true });
    expect(response.status).toBe(200);
    expect(await json(response)).toMatchObject({ wrote: false, added: 1 });
    expect((await read(id)).status).toBe(404);
  });
});

describe("reading stories", () => {
  it("lists archived stories only when asked", async () => {
    const [shown, hidden] = [newStoryId(), newStoryId()];
    for (const id of [shown, hidden]) await send(id, { story: storyInput(`I am ${id}.`) });
    expect((await shelve(hidden, { archived: true })).status).toBe(200);

    const ids = async (query: string) => (await json(await listed(query))).items.map((item: { id: string }) => item.id);
    expect(await ids("")).toContain(shown);
    expect(await ids("")).not.toContain(hidden);
    expect(await ids("?archived=1")).toContain(hidden);
    expect(await ids("?archived=1")).not.toContain(shown);

    expect((await send(hidden, { story: storyInput("New."), expectedVersion: 1 })).status).toBe(409);
    expect((await shelve(hidden, { archived: false })).status).toBe(200);
    expect(await ids("")).toContain(hidden);
  });

  it.each(["?zone=1", "?archived=yes"])("400 on %s", async (query) => {
    expect((await listed(query)).status).toBe(400);
  });

  it("gives the document as it can be sent back", async () => {
    const id = newStoryId();
    await send(id, { story: storyInput("One.", "Two.") });
    const { story, version } = await json(await read(id));
    const response = await send(id, { story, expectedVersion: version });
    expect(await json(response)).toMatchObject({ wrote: false, kept: 2 });
    expect((await read(id, undefined, "?version=1")).status).toBe(400);
  });

  it("shows the history, and puts an earlier version back", async () => {
    const id = newStoryId();
    await send(id, { story: storyInput("One."), note: "first" });
    await send(id, { story: storyInput("Two."), expectedVersion: 1 });

    const { items } = await json(await history(id));
    expect(items.map((item: { version: number; isCurrent: boolean }) => [item.version, item.isCurrent])).toEqual([
      [2, true],
      [1, false],
    ]);
    const old = await json(await history(id, "?version=1"));
    expect(old).toMatchObject({ version: 1, note: "first" });
    expect(old.story.parts[0].lines[0].say).toBe("One.");

    expect((await back(id, { version: 99 })).status).toBe(404);
    const restored = await back(id, { version: 1 });
    expect(restored.status).toBe(200);
    expect(await json(restored)).toMatchObject({ version: 1 });
    expect(await json(await read(id))).toMatchObject({ version: 1 });
  });

  it("404 on a story or version that is not there", async () => {
    const id = newStoryId();
    expect((await read(id)).status).toBe(404);
    expect((await history(id)).status).toBe(404);
    expect((await back(id, { version: 1 })).status).toBe(404);
    expect((await shelve(id, { archived: true })).status).toBe(404);
    await send(id, { story: storyInput("One.") });
    expect((await history(id, "?version=2")).status).toBe(404);
    expect((await history(id, "?version=99999999999")).status).toBe(400);
  });

  it.each([{}, { version: "1" }, { version: 1, extra: 1 }, { version: 99999999999 }])(
    "400 on the restore body %j",
    async (body) => {
      expect((await back("some-story", body)).status).toBe(400);
    },
  );
  it.each([{}, { archived: "false" }, { archived: true, extra: 1 }])("400 on the archive body %j", async (body) => {
    expect((await shelve("some-story", body)).status).toBe(400);
  });
});

describe("GET /api/v1", () => {
  const described = async (auth: string) =>
    JSON.stringify(
      await json(await about(new Request("https://example.com/api/v1", { headers: { authorization: `Bearer ${auth}` } }))),
    );

  it("tells only site admins about stories", async () => {
    expect(await described(admin)).toContain("PUT /api/v1/stories/{id}");
    expect(await described(outsider)).not.toMatch(/stor(y|ies)\b/i);
  });
});
