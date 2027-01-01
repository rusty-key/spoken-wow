/**
 * Which English line a greeting translates, answered by whoever edits its language.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { asSystem } from "@/lib/teams/testing";

/** Every language the mocked viewer may edit; the route's gate asks about exactly one. */
const editable = new Set<string>();

vi.mock("@/lib/generation/authz", () => ({
  requireCapability: async (capability: string, lang: string) =>
    capability === "text" && editable.has(lang)
      ? { session: { user: { id: "test" } }, denied: null }
      : { session: null, denied: Response.json({ error: "not allowed" }, { status: 403 }) },
}));

// The session's "test" user does not exist, so a real insert would only log a foreign-key error.
const { recordActivity } = vi.hoisted(() => ({ recordActivity: vi.fn() }));
vi.mock("@/lib/activity/store", () => ({ recordActivity }));

import { GET, POST } from "./route";

/** Ids of this run's own, so a concurrent run's cleanup can't race this one's rows. */
const run = Math.random().toString(36).slice(2, 10);
const ip = `test-${run}`;
const npcId = 900_000_000 + Math.floor(Math.random() * 90_000_000);
const lines = [`g:pick-own-${run}`, `g:pick-other-${run}`];

beforeAll(async () => {
  for (const [index, lineId] of lines.entries()) {
    await asSystem.query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "fileName", "text", "originalText", "generatable")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'gossip', $2, 'Greetings.', 'Greetings.', true)`,
      [lineId, lineId.slice(2)],
    );
    await asSystem.query(
      `insert into "quest_line_speaker"
         ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "flavor", "voice")
       values ($1, 0, 'enUS', $2, 'creature', $3, 'Test Speaker', 'orc', 'male', 'warrior', 'orc-male-warrior')`,
      [lineId, 1_100_000_000 + (npcId % 90_000_000) * 2 + index, npcId + index],
    );
  }
});

afterEach(async () => {
  editable.clear();
  recordActivity.mockClear();
  await asSystem.query(`delete from "contribution" where "ip" = $1`, [ip]);
});

afterAll(async () => {
  await asSystem.query(`delete from "quest_line_speaker" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "quest_line" where "lineId" = any($1::text[])`, [lines]);
  await asSystem.query(`delete from "entity_name" where "kind" = 'creature' and "entityId" = any($1::text[])`, [
    [npcId, npcId + 1].map(String),
  ]);
  await closeDb();
});

async function contribution({ locale = "ptBR", status = "new", meta = {} }: { locale?: string; status?: string; meta?: object } = {}): Promise<number> {
  const { rows } = await asSystem.query<{ id: number }>(
    `insert into "contribution" ("source", "key", "locale", "build", "meta", "raw", "dedup", "text", "ip", "status")
     values ('quests', $3, $4, '1.15.7/1', $5, 'raw', $2, 'Saudações.', $1, $6) returning "id"`,
    [ip, `${ip}-${Math.random()}`, `npc:${npcId}`, locale, { kind: "creature", npc: `${npcId} Orador`, ...meta }, status],
  );
  return rows[0].id;
}

async function pickOf(id: number): Promise<string | null> {
  const { rows } = await asSystem.query(`select "matchLineId" from "contribution" where "id" = $1`, [id]);
  return rows[0].matchLineId;
}

const URL_ = "https://example.com/api/contributions/english-line";
const get = (id: number) => GET(new NextRequest(`${URL_}?id=${id}`));
const post = (body: unknown) =>
  POST(new Request(URL_, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("/api/contributions/english-line", () => {
  it("lists the English lines the row's NPC speaks", async () => {
    editable.add("ptBR");
    const response = await get(await contribution());
    expect(await response.json()).toEqual({ lines: [{ lineId: lines[0], english: "Greetings.", current: null, wordings: [], stamp: null }] });
  });

  it("records a pick and clears it, logging both", async () => {
    editable.add("ptBR");
    const id = await contribution();
    expect((await post({ id, lineId: lines[0] })).status).toBe(200);
    expect(await pickOf(id)).toBe(lines[0]);
    expect(recordActivity).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "contribution.edited", subject: String(id), detail: { field: "match", value: { lineId: lines[0] } } }),
    );
    expect((await post({ id, clear: true })).status).toBe(200);
    expect(await pickOf(id)).toBeNull();
  });

  it("refuses a line that does not exist, and one another NPC speaks", async () => {
    editable.add("ptBR");
    const id = await contribution();
    expect((await post({ id, lineId: "g:nothing" })).status).toBe(400);
    expect((await post({ id, lineId: lines[1] })).status).toBe(400);
    expect((await post({ id })).status).toBe(400);
    expect(await pickOf(id)).toBeNull();
  });

  it("refuses a viewer who cannot edit the row's language", async () => {
    editable.add("deDE");
    const id = await contribution();
    expect((await get(id)).status).toBe(403);
    expect((await post({ id, lineId: lines[0] })).status).toBe(403);
    expect(await pickOf(id)).toBeNull();
  });

  it("refuses an English row, a quest's row, and a decided one", async () => {
    editable.add("ptBR").add("enUS");
    expect((await post({ id: await contribution({ locale: "enUS" }), lineId: lines[0] })).status).toBe(409);
    expect((await post({ id: await contribution({ meta: { quest: "33", event: "accept" } }), lineId: lines[0] })).status).toBe(409);
    expect((await post({ id: await contribution({ status: "rejected" }), lineId: lines[0] })).status).toBe(409);
  });
});
