/**
 * Which clients an NPC is in, against a real Postgres.
 *
 * Needs DATABASE_URL and migrations applied:
 *   deploy/web/bin/migrate.sh "$PWD/apps/web"
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

import { listNpcClients } from "./clients";
import { resolutionKey } from "./store";

let npcId: number;
let ip: string;

beforeEach(() => {
  npcId = 900_000_000 + Math.floor(Math.random() * 90_000_000);
  ip = `npc-clients-${npcId}`;
});

afterEach(async () => {
  await db().query(`delete from "contribution" where "ip" = $1`, [ip]);
  await db().query(`delete from "entity_name" where "entityId" = $1`, [String(npcId)]);
});

afterAll(async () => {
  await closeDb();
});

async function contributed(build: string, kind = "creature") {
  await db().query(
    `insert into "contribution" ("source", "key", "build", "meta", "raw", "dedup", "text", "ip")
     values ('quests', 'q:1:accept', $1, $2, 'raw', $3, 'Words.', $4)`,
    [build, { npc: `${npcId} Lady Sylvanas Windrunner`, kind }, `${ip}-${Math.random()}`, ip],
  );
}

async function extracted() {
  await db().query(
    `insert into "entity_name" ("kind", "entityId", "lang", "version", "isCurrent", "origin", "name")
     values ('creature', $1, 'enUS', 1, true, 'extracted', 'Lady Sylvanas Windrunner')`,
    [String(npcId)],
  );
}

describe("listNpcClients", () => {
  // Sylvanas: npc."build" says TBC Anniversary, yet Forever players send her too.
  it("is every client that sent the NPC, not only the first", async () => {
    await contributed("2.5.6/70006");
    await contributed("1.60.1/70790");
    await contributed("1.60.1/70938");
    const families = (await listNpcClients()).get(resolutionKey("creature", npcId));
    expect(families?.toSorted()).toEqual(["anniversary", "forever"]);
  });

  it("puts an NPC the Classic extract names in Era and Forever", async () => {
    await extracted();
    await contributed("2.5.6/70006");
    const families = (await listNpcClients()).get(resolutionKey("creature", npcId));
    expect(families?.toSorted()).toEqual(["anniversary", "era", "forever"]);
  });

  it("keeps the kinds apart and skips a build the client could not read", async () => {
    await contributed("1.15.7/61582", "gameobject");
    await contributed("?/?");
    const clients = await listNpcClients();
    expect(clients.get(resolutionKey("gameobject", npcId))).toEqual(["era"]);
    expect(clients.get(resolutionKey("creature", npcId))).toBeUndefined();
  });
});
