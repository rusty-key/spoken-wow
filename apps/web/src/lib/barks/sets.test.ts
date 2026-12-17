/** Against a real Postgres: a voice set given its NPC type on /barks. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { asSystem } from "@/lib/teams/testing";

import { BarkSetMissing, BarkTypeUnknown, barkSets, setBarkSetType } from "./sets";

const SET = -Math.floor(1e6 + Math.random() * 1e9);
const GREETING = SET - 1;
const FAREWELL = SET - 2;
const UNHEARD = SET - 3;
const FLAVOR = `t${Math.random().toString(36).slice(2, 10)}`;
const USER = `test-bark-sets-${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test', $2, false)`,
    [USER, `${USER}@example.invalid`]);
  await asSystem.query(`insert into "flavor" ("race", "gender", "flavor") values ('orc', 'male', $1)`, [FLAVOR]);
  // A named NPC's own set: the game names no type for it.
  await asSystem.query(
    `insert into "npc_bark_set" ("setId", "greeting", "farewell", "pissed", "build")
     values ($1, $2, $3, '{}', 'test')`,
    [SET, [GREETING, UNHEARD], [FAREWELL]]);
  await asSystem.query(
    `insert into "npc_bark_clip" ("gameFile", "text") values ($1, 'For the Horde.'), ($2, 'Lok''tar.')`,
    [GREETING, FAREWELL]);
});

afterAll(async () => {
  await asSystem.query(`delete from "npc_bark" where "gameFile" in ($1, $2, $3)`, [GREETING, FAREWELL, UNHEARD]);
  await asSystem.query(`delete from "npc_bark_clip" where "gameFile" in ($1, $2)`, [GREETING, FAREWELL]);
  await asSystem.query(`delete from "npc_bark_set" where "setId" = $1`, [SET]);
  await asSystem.query(`delete from "flavor" where "flavor" = $1`, [FLAVOR]);
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
});

describe("setBarkSetType", () => {
  it("lists a set the game names no type for, with its clips and how many are transcribed", async () => {
    const set = (await barkSets()).find((row) => row.setId === SET);
    expect(set).toMatchObject({ type: null, edited: false, clips: 3, transcribed: 2 });
  });

  it("gives the set its type and a bark for each transcribed clip, of the kind the set plays it as", async () => {
    expect(await setBarkSetType(SET, { race: "orc", gender: "male", flavor: FLAVOR }, USER)).toBe(2);
    const { rows } = await asSystem.query(
      `select "gameFile", "kind", "text", "flavor", "isCurrent", "origin" from "npc_bark"
        where "gameFile" in ($1, $2, $3) order by "gameFile" desc`,
      [GREETING, FAREWELL, UNHEARD]);
    expect(rows).toEqual([
      { gameFile: GREETING, kind: "greeting", text: "For the Horde.", flavor: FLAVOR, isCurrent: true, origin: "extracted" },
      { gameFile: FAREWELL, kind: "farewell", text: "Lok'tar.", flavor: FLAVOR, isCurrent: true, origin: "extracted" },
    ]);
    const set = (await barkSets()).find((row) => row.setId === SET);
    expect(set).toMatchObject({ type: `orc-male-${FLAVOR}`, edited: true });
  });

  it("writes nothing twice when the type is given again", async () => {
    expect(await setBarkSetType(SET, { race: "orc", gender: "male", flavor: FLAVOR }, USER)).toBe(0);
  });

  it("refuses a flavor the roster does not have, and a set that does not exist", async () => {
    await expect(setBarkSetType(SET, { race: "orc", gender: "male", flavor: "nosuchflavor" }, USER))
      .rejects.toBeInstanceOf(BarkTypeUnknown);
    await expect(setBarkSetType(SET - 10, { race: "orc", gender: "male", flavor: FLAVOR }, USER))
      .rejects.toBeInstanceOf(BarkSetMissing);
  });
});
