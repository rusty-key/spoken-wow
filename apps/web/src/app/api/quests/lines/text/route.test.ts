/**
 * The original-text route against a real Postgres, with only the session and its grants mocked.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import type { Grant } from "@/lib/permissions";
import { asSystem, systemRows } from "@/lib/teams/testing";

const viewer = vi.hoisted(() => ({ grants: [] as Grant[] }));
const USER = vi.hoisted(() => `test-quest-text-${Math.random().toString(36).slice(2, 10)}`);

vi.mock("@/lib/session", () => ({ currentSession: async () => ({ user: { id: USER, role: null } }) }));
vi.mock("@/lib/grants/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/grants/store")>()),
  viewerOf: async () => ({ role: null, grants: viewer.grants }),
}));

import { GET, POST, PUT } from "./route";

const LINE = "q:1999999997:accept";

const at = (lang: string, rest = "") => `http://test/api/quests/lines/text?lang=${lang}${rest}`;
const put = (body: object, lang = "deDE") =>
  PUT(new Request(at(lang), { method: "PUT", body: JSON.stringify({ variant: 0, ...body }) }));
const post = (body: object) =>
  POST(new Request(at("deDE"), { method: "POST", body: JSON.stringify({ variant: 0, ...body }) }));
const live = () =>
  systemRows<{ lineId: string; version: number; text: string }>(
    `select "lineId", "version", "text" from "quest_line"
      where "lineId" like $1 || '%' and "lang" = 'deDE' and "isCurrent" order by "lineId"`,
    [LINE],
  );

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test Text', $2, false)`,
    [USER, `${USER}@example.invalid`],
  );
});

beforeEach(async () => {
  viewer.grants = [{ lang: "deDE", capability: "text" }];
  await asSystem.query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName",
        "text", "originalText", "generatable")
     values ($1, 0, 'deDE', 1, true, 'contributed', 'accept', 1999999997, 'test-quest-text', 'Seit gegrüßt.', 'Well met.', true)`,
    [LINE],
  );
});

afterEach(async () => {
  await asSystem.query(`delete from "activity" where "actorId" = $1`, [USER]);
  await asSystem.query(`delete from "quest_line" where "lineId" like $1 || '%'`, [LINE]);
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
  await closeDb();
});

describe("the original text of a quest line", () => {
  it("is a text maintainer's to change, without regenerate", async () => {
    const response = await put({ lineId: LINE, text: "Seid gegrüßt.", expectedVersion: 1 });
    expect(response.status).toBe(200);
    expect((await response.json()).version).toMatchObject({ version: 2, lines: [LINE] });
    expect(await live()).toEqual([{ lineId: LINE, version: 2, text: "Seid gegrüßt." }]);
  });

  it("is not a voice maintainer's to change", async () => {
    viewer.grants = [{ lang: "deDE", capability: "regenerate" }];
    expect((await put({ lineId: LINE, text: "Seid gegrüßt." })).status).toBe(403);
    expect((await live())[0].version).toBe(1);
  });

  it("refuses a save over a version the editor never saw", async () => {
    await put({ lineId: LINE, text: "Seid gegrüßt.", expectedVersion: 1 });
    expect((await put({ lineId: LINE, text: "Hallo.", expectedVersion: 1 })).status).toBe(409);
  });

  // The explorer lists a second voice's row as `{lineId}~{voice}`; its text is the line's.
  it("is reached from another voice's row, to read, save and put back", async () => {
    const row = `${LINE}~orc-male-standard`;
    expect((await put({ lineId: row, text: "Seid gegrüßt.", expectedVersion: 1 })).status).toBe(200);
    const read = await GET(new Request(at("deDE", `&variant=0&lineId=${encodeURIComponent(row)}`)));
    expect((await read.json()).versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    expect((await post({ lineId: row, version: 1 })).status).toBe(200);
    expect(await live()).toEqual([{ lineId: LINE, version: 1, text: "Seit gegrüßt." }]);
  });

  it("names both lines a $G branch splits it into", async () => {
    const response = await put({ lineId: LINE, text: "Seid gegrüßt, $gBruder:Schwester;.", expectedVersion: 1 });
    expect((await response.json()).version.lines).toEqual([`${LINE}:m`, `${LINE}:f`]);
    expect((await live()).map((line) => line.lineId)).toEqual([`${LINE}:f`, `${LINE}:m`]);
  });
});
