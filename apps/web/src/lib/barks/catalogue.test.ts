/**
 * Against a real Postgres: what a language reads of npc_bark, and which voice and sets come with it.
 * Each test's barks use negative game files, removed after.
 */
import { afterEach, describe, expect, it } from "vitest";

import { asSystem } from "@/lib/teams/testing";

import { barkCatalogue, entryOf } from "./catalogue";

const FILE = -Math.floor(1e6 + Math.random() * 1e9);

afterEach(async () => {
  await asSystem.query(`delete from "npc_bark" where "gameFile" between $1 and $1 + 10`, [FILE]);
  await asSystem.query(`delete from "npc_bark_set" where "setId" between $1 and $1 + 10`, [FILE]);
});

describe("entryOf", () => {
  it("names a bark's id after its type and its file after its voice", () => {
    const entry = entryOf({ gameFile: 557779, race: "orc", gender: "female", flavor: "standard",
      kind: "farewell", text: "May your blades never dull.", version: 1, voice: "orc-female-v2", sets: [57] });
    expect(entry.id).toBe("n:557779:orc-female-standard");
    expect(entry.file).toBe("barks/n557779-orc-female-v2.mp3");
  });

  it("has no file without a voice", () => {
    expect(entryOf({ gameFile: 1, race: "orc", gender: "female", flavor: null, kind: "pissed",
      text: "<grunts>", version: 1, voice: null, sets: [] }).file).toBeNull();
  });
});

describe("barkCatalogue", () => {
  it("lists the current version with the sets that play it", async () => {
    await asSystem.query(
      `insert into "npc_bark_set" values ($1, 'orc', 'female', 'standard', array[$2::int], '{}', '{}', 'test')`,
      [FILE, FILE + 1]);
    for (const [version, current, text] of [[1, false, "Old."], [2, true, "New."]] as const) {
      await asSystem.query(
        `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                                 "isCurrent", "origin", "text", "originalText")
         values ($1, 'orc', 'female', 'standard', 'greeting', 'enUS', $2, $3, 'extracted', $4, $4)`,
        [FILE + 1, version, current, text]);
    }
    const mine = (await barkCatalogue("enUS")).filter((entry) => entry.gameFile === FILE + 1);
    expect(mine.map((entry) => [entry.text, entry.version, entry.sets])).toEqual([["New.", 2, [FILE]]]);
  });
});

describe("planBarks", () => {
  it("queues a voiced bark at its file and drops an id nobody knows", async () => {
    const { planBarks } = await import("@/lib/generation/batch-plan");
    await asSystem.query(
      `insert into "npc_bark_set" values ($1, 'orc', 'female', 'standard', array[$1::int], '{}', '{}', 'test')`,
      [FILE + 2]);
    await asSystem.query(
      `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                               "isCurrent", "origin", "text", "originalText")
       values ($1, 'orc', 'female', 'standard', 'greeting', 'enUS', 1, true, 'extracted', 'Hi.', 'Hi.')`,
      [FILE + 2]);
    const id = `n:${FILE + 2}:orc-female-standard`;
    const plan = await planBarks([id, "n:1:nobody-male"], "enUS");
    expect(plan.jobs.map((job) => job.lineId)).toEqual([id]);
    expect(plan.jobs[0].file).toMatch(new RegExp(`^barks/n${FILE + 2}-.+\\.mp3$`));
    expect(plan.unknown).toEqual(["n:1:nobody-male"]);
  });
});

describe("barkLineIdSql", () => {
  it("names a bark as barkLineId does", async () => {
    const { barkLineId, barkLineIdSql } = await import("@/lib/contributions/naming");
    for (const flavor of ["standard", null]) {
      await asSystem.query(
        `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                                 "isCurrent", "origin", "text", "originalText")
         values ($1, 'orc', 'female', $2, 'greeting', 'enUS', 1, true, 'extracted', 'Hi.', 'Hi.')`,
        [FILE + 3, flavor]);
      const { rows } = await asSystem.query(
        `select ${barkLineIdSql("b")} as id from "npc_bark" b where "gameFile" = $1`, [FILE + 3]);
      expect(rows[0].id).toBe(barkLineId(FILE + 3, "orc", "female", flavor));
      await asSystem.query(`delete from "npc_bark" where "gameFile" = $1`, [FILE + 3]);
    }
  });
});
