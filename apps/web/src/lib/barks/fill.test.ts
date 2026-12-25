/**
 * Against a real Postgres: the barks each voice set wants follow its NPCs' types (migration 0172),
 * written by the database whatever changes a type. Negative ids, removed after.
 */
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSystem } from "@/lib/teams/testing";

import { barkCatalogue } from "./catalogue";

const BASE = -Math.floor(1e6 + Math.random() * 1e8) * 10;
const [GAME_SET, OWN_SET] = [BASE, BASE - 1];
const [GREETING, FAREWELL, OWN_GREETING] = [BASE - 2, BASE - 3, BASE - 4];
const [INNKEEPER, VARIMATHRAS, CHAMPION] = [BASE - 5, BASE - 6, BASE - 7];

async function npc(npcId: number, race: string, gender: string, flavor: string | null) {
  await asSystem.query(
    `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance")
     values ('creature', $1, $2, $3, $4, 'display')`,
    [npcId, race, gender, flavor]);
}

async function npcFlavor(npcId: number, flavor: string) {
  await asSystem.query(`update "npc" set "flavor" = $2 where "npcKind" = 'creature' and "npcId" = $1`, [npcId, flavor]);
}

async function types(gameFile: number): Promise<string[]> {
  const { rows } = await asSystem.query<{ type: string }>(
    `select concat_ws('-', "race", "gender", "flavor") as "type" from "npc_bark"
      where "gameFile" = $1 and "isCurrent" order by 1`,
    [gameFile]);
  return rows.map((row) => row.type);
}

beforeAll(async () => {
  await asSystem.query(
    `insert into "npc_bark_clip" ("gameFile", "text") values ($1, 'Welcome.'), ($2, 'Farewell.'), ($3, 'Lok''tar.')`,
    [GREETING, FAREWELL, OWN_GREETING]);
  // One set the game reads as orc-female-standard, and a named NPC's own, which it names no type for.
  await asSystem.query(
    `insert into "npc_bark_set" ("setId", "race", "gender", "flavor", "greeting", "farewell", "pissed", "build")
     values ($1, 'orc', 'female', 'standard', array[$3::int], array[$4::int], '{}', 'test'),
            ($2, null, null, null, array[$5::int], '{}', '{}', 'test')`,
    [GAME_SET, OWN_SET, GREETING, FAREWELL, OWN_GREETING]);
  await npc(INNKEEPER, "orc", "female", "standard");
  await npc(VARIMATHRAS, "orc", "female", "standard");
  await npc(CHAMPION, "orc", "male", "standard");
  await asSystem.query(
    `insert into "npc_bark_creature" ("npcId", "setId") values ($1, $3), ($2, $3), ($4, $5)`,
    [INNKEEPER, VARIMATHRAS, GAME_SET, CHAMPION, OWN_SET]);
});

afterAll(async () => {
  await asSystem.query(`delete from "npc_bark_creature" where "npcId" in ($1, $2, $3)`, [INNKEEPER, VARIMATHRAS, CHAMPION]);
  await asSystem.query(`delete from "npc" where "npcKind" = 'creature' and "npcId" in ($1, $2, $3)`,
    [INNKEEPER, VARIMATHRAS, CHAMPION]);
  await asSystem.query(`delete from "npc_bark_set" where "setId" in ($1, $2)`, [GAME_SET, OWN_SET]);
  await asSystem.query(`delete from "npc_bark" where "gameFile" in ($1, $2, $3)`, [GREETING, FAREWELL, OWN_GREETING]);
  await asSystem.query(`delete from "npc_bark_clip" where "gameFile" in ($1, $2, $3)`, [GREETING, FAREWELL, OWN_GREETING]);
});

describe("npc_bark_fill", () => {
  it("writes a set's barks in the type it is read by, from its clips' transcripts", async () => {
    expect(await types(GREETING)).toEqual(["orc-female-standard"]);
    expect(await types(FAREWELL)).toEqual(["orc-female-standard"]);
    const { rows } = await asSystem.query(`select "kind", "text" from "npc_bark" where "gameFile" = $1`, [FAREWELL]);
    expect(rows).toEqual([{ kind: "farewell", text: "Farewell." }]);
  });

  it("reads a set the game names no type for in the type of its creatures", async () => {
    expect(await types(OWN_GREETING)).toEqual(["orc-male-standard"]);
  });

  it("gives an NPC whose type changes barks of its new type for its set's clips, and keeps the set's", async () => {
    await asSystem.query(`update "npc" set "flavor" = 'shady' where "npcKind" = 'creature' and "npcId" = $1`, [VARIMATHRAS]);
    expect(await types(GREETING)).toEqual(["orc-female-shady", "orc-female-standard"]);
    expect(await types(FAREWELL)).toEqual(["orc-female-shady", "orc-female-standard"]);
  });

  it("lets two NPCs be given one new type at the same time", async () => {
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c spoken.team=*" });
    const [first, second] = [await pool.connect(), await pool.connect()];
    const retype = `update "npc" set "flavor" = 'official' where "npcKind" = 'creature' and "npcId" = $1`;
    try {
      await first.query("begin");
      await first.query(retype, [VARIMATHRAS]);
      const waiting = second.query(retype, [INNKEEPER]).then(() => "written", (error: Error) => error.message);
      // Long enough for the second to reach the first's uncommitted bark.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await first.query("commit");
      expect(await waiting).toBe("written");
    } finally {
      first.release();
      second.release();
      await pool.end();
      await npcFlavor(INNKEEPER, "standard");
      await npcFlavor(VARIMATHRAS, "shady");
    }
  });

  it("lists only the types a set still wants", async () => {
    await asSystem.query(`update "npc" set "flavor" = 'standard' where "npcKind" = 'creature' and "npcId" = $1`, [VARIMATHRAS]);
    const listed = (await barkCatalogue("enUS", GREETING)).map((entry) => entry.type);
    expect(listed).toEqual(["orc-female-standard"]);
  });
});
