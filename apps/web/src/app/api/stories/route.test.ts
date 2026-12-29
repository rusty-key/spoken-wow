/** The site's story routes, with real grants and only the session given. Needs DATABASE_URL. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Game } from "@/lib/game";
import { addGrants } from "@/lib/grants/store";
import { newStoryId, removeStories, storyInput } from "@/lib/stories/testing";
import { asSystem, systemRows, testUser } from "@/lib/teams/testing";

type Viewer = { user: { id: string; role: string | null } };
let viewer: Viewer | null = null;
let game: Game = "classic";
/** Whether several teams voice English, which walls them off from each other. */
let shared = false;
const released = vi.hoisted(() => ({ stories: false }));
vi.mock("@/lib/features", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/features")>();
  return { ...real, seesFeature: (...args: Parameters<typeof real.seesFeature>) => released.stories || real.seesFeature(...args) };
});
vi.mock("@/lib/session", () => ({ currentSession: async () => viewer }));
vi.mock("@/lib/teams/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/teams/store")>()),
  gameOf: async () => game,
  sharedLangs: async () => new Set(shared ? ["enUS"] : []),
}));

import { POST as archive } from "./[id]/archive/route";
import { POST as restore } from "./[id]/restore/route";
import { GET as one, PUT as put } from "./[id]/route";
import { GET as versions } from "./[id]/versions/route";
import { GET as tellers, PUT as saveTellers } from "./tellers/route";

const cleanups: (() => Promise<void>)[] = [];
let admin: Viewer;
let maintainer: Viewer;
/** Works in English without the text grant. */
let regenerator: Viewer;

beforeAll(async () => {
  const owner = await testUser("test-stories-site");
  const member = await testUser("test-stories-text");
  cleanups.push(owner.cleanup, member.cleanup);
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [owner.id]);
  await addGrants(member.id, "enUS", ["text"], owner.id);
  const other = await testUser("test-stories-voice");
  cleanups.push(other.cleanup);
  await addGrants(other.id, "enUS", ["regenerate"], owner.id);
  regenerator = { user: { id: other.id, role: null } };
  admin = { user: { id: owner.id, role: "admin" } };
  maintainer = { user: { id: member.id, role: null } };
});

beforeEach(() => {
  viewer = admin;
  game = "classic";
  released.stories = false;
  shared = false;
});

afterAll(async () => {
  await removeStories();
  for (const cleanup of cleanups) await cleanup();
  await closeDb();
});

const request = (method = "GET", body?: unknown, query = "") =>
  new Request(`https://example.com/api/stories${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json();

const everyRoute: [string, (query?: string) => Promise<Response>][] = [
  ["read", (query) => one(request("GET", undefined, query), at("some-story"))],
  ["save", (query) => put(request("PUT", { story: storyInput("Hello.") }, query), at("some-story"))],
  ["versions", (query) => versions(request("GET", undefined, query), at("some-story"))],
  ["restore", (query) => restore(request("POST", { version: 1 }, query), at("some-story"))],
  ["archive", (query) => archive(request("POST", { archived: true }, query), at("some-story"))],
  ["tellers", (query) => tellers(request("GET", undefined, query))],
  ["save tellers", (query) => saveTellers(request("PUT", { tellers: [] }, query))],
];

describe("who may use them", () => {
  it.each(everyRoute)("%s: 401 signed out", async (_name, call) => {
    viewer = null;
    expect((await call()).status).toBe(401);
  });
  it.each(everyRoute)("%s: 403 to a maintainer while unreleased", async (_name, call) => {
    viewer = maintainer;
    expect((await call()).status).toBe(403);
  });
  it.each([
    ["read", 404, 404],
    ["versions", 404, 404],
    ["tellers", 200, 200],
    ["save", 422, 403],
    ["restore", 404, 403],
    ["archive", 404, 403],
    ["save tellers", 403, 403],
  ])("%s: once released, answers %i to who holds text and %i to who does not", async (name, withText, without) => {
    released.stories = true;
    const call = everyRoute.find(([each]) => each === name)![1];
    viewer = maintainer;
    // Text the store refuses, so that nothing is saved.
    const asked = name === "save" ? put(request("PUT", { story: {} }), at("some-story")) : call();
    expect((await asked).status).toBe(withText);
    viewer = regenerator;
    expect((await call()).status).toBe(without);
  });
  it.each(everyRoute)("%s: 404 at an address naming a team the request does not act in", async (_name, call) => {
    shared = true;
    expect((await call("?team=no-such-team")).status).toBe(404);
  });
  it.each(everyRoute)("%s: 400 in another language, and for a Retail team", async (_name, call) => {
    expect((await call("?lang=deDE")).status).toBe(400);
    game = "retail";
    expect((await call()).status).toBe(400);
  });
});

it("saves, lists the versions with their author, restores and archives", async () => {
  const id = newStoryId();
  const created = await put(request("PUT", { story: storyInput("One.") }), at(id));
  expect(created.status).toBe(201);
  expect((await put(request("PUT", { story: storyInput("Two."), expectedVersion: 1 }), at(id))).status).toBe(200);
  expect((await put(request("PUT", { story: storyInput("Three."), expectedVersion: 1 }), at(id))).status).toBe(409);

  const { items } = await json(await versions(request(), at(id)));
  expect(items[0]).toMatchObject({ version: 2, isCurrent: true, origin: "edited", editedByName: admin.user.id });
  expect((await restore(request("POST", { version: 1 }), at(id))).status).toBe(200);
  expect(await json(await one(request(), at(id)))).toMatchObject({ version: 1 });
  expect((await archive(request("POST", { archived: true }), at(id))).status).toBe(200);
  expect(await json(await one(request(), at(id)))).toMatchObject({ archivedAt: expect.any(String) });
});

it.each(["a\u0000b", "Not A Slug", "new", "tellers"])("finds no story at %j", async (id) => {
  expect((await one(request(), at(id))).status).toBe(404);
  expect((await versions(request(), at(id))).status).toBe(404);
  expect((await restore(request("POST", { version: 1 }), at(id))).status).toBe(404);
  expect((await archive(request("POST", { archived: true }), at(id))).status).toBe(404);
  expect((await put(request("PUT", { story: storyInput("One.") }), at(id))).status).toBe(400);
});

describe("tellers", () => {
  const rows = () => systemRows(`select "race", "gender", "flavor", "enabled" from "story_teller" order by "position"`);

  it("gives a voice to the tellers with a flavor only", async () => {
    const { tellers: list } = await json(await tellers(request()));
    expect(list).toHaveLength(16);
    const of = (race: string, gender: string) =>
      list.find((each: { race: string; gender: string }) => each.race === race && each.gender === gender);
    expect(of("tauren", "male")).toMatchObject({ flavor: null, voice: null, enabled: true });
    expect(of("orc", "male").flavors).toContain("standard");
    expect(of("human", "male")).toMatchObject({ enabled: false, side: "alliance" });
  });

  it("saves a change, and refuses what it does not know without saving any", async () => {
    const before = await rows();
    const orc = { race: "orc", gender: "male", flavor: null, enabled: false };
    try {
      for (const bad of [
        { ...orc, race: "murloc" },
        { ...orc, flavor: "nonsense" },
        { ...orc, enabled: "yes" },
      ]) {
        expect((await saveTellers(request("PUT", { tellers: [orc, bad] }))).status).toBe(400);
      }
      expect(await rows()).toEqual(before);
      expect((await saveTellers(request("PUT", { tellers: [orc] }))).status).toBe(200);
      expect((await rows())[0]).toEqual(orc);
      expect((await rows()).slice(1)).toEqual(before.slice(1));
    } finally {
      await asSystem.query(`update "story_teller" set "flavor" = 'standard', "enabled" = true where "race" = 'orc' and "gender" = 'male'`);
    }
  });

  it("shows a flavor deleted from the roster as none, so that the list saves back", async () => {
    await asSystem.query(`update "story_teller" set "flavor" = 'gone' where "race" = 'orc' and "gender" = 'male'`);
    try {
      const { tellers: list } = await json(await tellers(request()));
      expect(list[0]).toMatchObject({ race: "orc", flavor: null, voice: null });
      expect((await saveTellers(request("PUT", { tellers: list }))).status).toBe(200);
    } finally {
      await asSystem.query(`update "story_teller" set "flavor" = 'standard' where "race" = 'orc' and "gender" = 'male'`);
    }
  });
});
