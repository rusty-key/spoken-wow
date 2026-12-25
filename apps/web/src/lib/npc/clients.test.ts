/**
 * Which clients an NPC is in, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied:
 *   deploy/web/bin/migrate.sh "$PWD/apps/web"
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Submission } from "@/lib/contributions/contributions";
import { intakeStates } from "@/lib/contributions/intake";
import { closeDb, db } from "@/lib/db";

import { listNpcClients, recordNpcClients } from "./clients";
import { resolutionKey, type NpcRowKind } from "./store";

let npcId: number;
let lineId: string;

beforeEach(() => {
  npcId = 1_900_000_000 + Math.floor(Math.random() * 90_000_000);
  lineId = `q:${npcId}:accept`;
});

afterEach(async () => {
  await db().query(`delete from "npc_client" where "npcId" = $1`, [npcId]);
  await db().query(`delete from "line_client" where "subject" = $1`, [`q:${npcId}`]);
  await db().query(`delete from "quest_line_speaker" where "lineId" = $1`, [lineId]);
  await db().query(`delete from "quest_line" where "lineId" = $1`, [lineId]);
  await db().query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
});

afterAll(async () => {
  await closeDb();
});

const seen = (build: string, meta: Record<string, string> = {}) =>
  recordNpcClients("classic", [{ build, meta: { npc: `${npcId} Lady Sylvanas Windrunner`, kind: "creature", ...meta } }]);

const clients = async (kind: NpcRowKind = "creature") =>
  (await listNpcClients("classic")).get(resolutionKey(kind, npcId));

/** A quest line this NPC speaks; its speaker row names the NPC in entity_name as 'extracted'. */
async function speaks(origin: string, addedBy: string | null = null) {
  await db().query(
    `insert into "quest_line"
       ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
     values ($1, 0, 'enUS', 1, true, $2, 'accept', $3, $1, 'Hail.', 'Hail.')`,
    [lineId, origin, npcId],
  );
  await db().query(
    `insert into "quest_line_speaker"
       ("lineId", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice", "addedBy")
     select $1, 'enUS', coalesce(max("ord"), 0) + 1, 'creature', $2, 'Tester', 'human', 'male', 'human-male-standard', $3
       from "quest_line_speaker" where "lang" = 'enUS'`,
    [lineId, npcId, addedBy],
  );
}

describe("the clients an NPC is in", () => {
  it("is every client that sent the NPC, not only the first", async () => {
    await seen("2.5.6/70006");
    await seen("1.60.1/70790");
    await seen("1.60.1/70938");
    expect(await clients()).toEqual(["anniversary", "forever"]);
  });

  it("keeps the client of a line the corpus already has", async () => {
    await speaks("contributed", "tester");
    const submission: Submission = {
      source: "quests", key: "test", locale: "enUS", build: "1.60.1/70938", text: "Hail.",
      meta: { quest: String(npcId), event: "accept", npc: `${npcId} Tester`, kind: "creature" }, raw: "raw", dedup: "test",
    };
    const [state] = await intakeStates("classic", [submission]);
    expect(state.kind).toBe("known");
    expect(await clients()).toEqual(["forever"]);
  });

  it("puts an NPC the Classic extract has in Era and Forever", async () => {
    await speaks("extracted");
    await seen("2.5.6/70006");
    expect(await clients()).toEqual(["era", "anniversary", "forever"]);
  });

  it("does not take a TBC NPC as Classic's because an accepted line named it", async () => {
    await speaks("contributed", "tester");
    const { rows } = await db().query(`select 1 from "entity_name" where "entityId" = $1 and "origin" = 'extracted'`, [String(npcId)]);
    expect(rows).toHaveLength(1);
    await seen("2.5.6/70006");
    expect(await clients()).toEqual(["anniversary"]);
  });

  it("does not take a TBC NPC as Forever's because the Wowhead import names it", async () => {
    await seen("2.5.6/70006");
    await seen("1.60.1/70235", { from: "wowhead" });
    expect(await clients()).toEqual(["anniversary"]);
  });

  it("reads an NPC sent by id alone", async () => {
    await seen("1.15.9/61582", { npc: String(npcId) });
    expect(await clients()).toEqual(["era"]);
  });

  it("takes a player's word over the Wowhead import's", async () => {
    await db().query(
      `insert into "npc_client" ("npcKind", "npcId", "version", "seeded") values ('creature', $1, '1.60.1', true)`,
      [npcId],
    );
    await seen("1.60.1/70938");
    const { rows } = await db().query(`select "seeded" from "npc_client" where "npcId" = $1`, [npcId]);
    expect(rows).toEqual([{ seeded: false }]);
  });

  it("keeps the kinds apart, and records nothing for a build no client reports or for Retail", async () => {
    await seen("1.15.9/61582", { kind: "gameobject" });
    await seen("?/?");
    await seen("9.x-made-up/1");
    await recordNpcClients("retail", [{ build: "12.0.7/65432", meta: { npc: `${npcId} Tester`, kind: "creature" } }]);
    expect(await clients("gameobject")).toEqual(["era"]);
    expect(await clients()).toBeUndefined();
    expect(await listNpcClients("retail")).toEqual(new Map());
  });
});
