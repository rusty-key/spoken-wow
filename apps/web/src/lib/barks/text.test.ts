/** Against a real Postgres: a bark's versions, and the writes that change them. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { asTeam } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, dropTeam, newTeamIn } from "@/lib/teams/testing";

import { parseBarkLineId } from "@/lib/contributions/naming";

import { BarkConflict, BarkMissing, barkHistory, restoreBark, saveBark } from "./text";

const FILE = -Math.floor(1e6 + Math.random() * 1e9);
const ID = `n:${FILE}:orc-female-standard`;
const USER = `test-bark-text-${Math.random().toString(36).slice(2, 10)}`;

beforeAll(async () => {
  await asSystem.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ($1, 'Test', $2, false)`,
    [USER, `${USER}@example.invalid`]);
});

afterEach(async () => {
  await asSystem.query(`delete from "npc_bark" where "gameFile" = $1`, [FILE]);
  await asSystem.query(`delete from "activity" where "lineId" = $1`, [ID]);
});

afterAll(async () => {
  await asSystem.query(`delete from "user" where "id" = $1`, [USER]);
});

async function extracted(text: string) {
  await asSystem.query(
    `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "kind", "lang", "version",
                             "isCurrent", "origin", "text")
     values ($1, 'orc', 'female', 'standard', 'greeting', 'enUS', 1, true, 'extracted', $2)`,
    [FILE, text]);
}

describe("parseBarkLineId", () => {
  it("reads the game file and the type, with or without a flavor", () => {
    expect(parseBarkLineId("n:557779:orc-female-standard")).toEqual(
      { gameFile: 557779, race: "orc", gender: "female", flavor: "standard" });
    expect(parseBarkLineId("n:-5:bloodelf-female")).toEqual(
      { gameFile: -5, race: "bloodelf", gender: "female", flavor: null });
    expect(parseBarkLineId("q:5:accept")).toBeNull();
  });
});

describe("saveBark", () => {
  it("writes an edited version 2 over the extracted one, and keeps its kind", async () => {
    await extracted("Mok'ra.");
    const saved = await saveBark({ lang: "enUS", lineId: ID, text: "Mok'ra, friend.", editedBy: USER, expectedVersion: 1 });
    expect([saved.version, saved.origin, saved.wrote]).toEqual([2, "edited", true]);
    const history = await barkHistory(ID, "enUS");
    expect(history.map((v) => [v.version, v.isCurrent])).toEqual([[2, true], [1, false]]);
    const { rows } = await asSystem.query(`select "kind" from "npc_bark" where "gameFile" = $1 and "version" = 2`, [FILE]);
    expect(rows[0]).toEqual({ kind: "greeting" });
  });

  it("refuses a stale editor and writes nothing for the same text", async () => {
    await extracted("Mok'ra.");
    await expect(saveBark({ lang: "enUS", lineId: ID, text: "X.", editedBy: USER, expectedVersion: 7 }))
      .rejects.toBeInstanceOf(BarkConflict);
    expect((await saveBark({ lang: "enUS", lineId: ID, text: "Mok'ra.", editedBy: USER })).wrote).toBe(false);
  });

  it("does not know a bark the table lacks", async () => {
    await expect(saveBark({ lang: "enUS", lineId: ID, text: "X.", editedBy: USER })).rejects.toBeInstanceOf(BarkMissing);
  });
});

describe("restoreBark", () => {
  it("moves the live flag back", async () => {
    await extracted("Mok'ra.");
    await saveBark({ lang: "enUS", lineId: ID, text: "Changed.", editedBy: USER });
    expect((await restoreBark(ID, 1, "enUS", USER)).text).toBe("Mok'ra.");
  });
});

describe("somebody acting in a Retail team", () => {
  it("reads, edits and restores none of Classic's barks", async () => {
    const retail = await newTeamIn("enUS", false, "barks-retail");
    try {
      await asSystem.query(`update "team" set "game" = 'retail' where "id" = $1`, [retail]);
      forgetTeams();
      await extracted("Hail.");
      await asTeam("enUS", retail, async () => {
        expect(await barkHistory(ID, "enUS")).toEqual([]);
        await expect(saveBark({ lang: "enUS", lineId: ID, text: "Lok'tar.", editedBy: USER })).rejects.toBeInstanceOf(BarkMissing);
        await expect(restoreBark(ID, 1, "enUS", USER)).rejects.toBeInstanceOf(BarkMissing);
      });
      const { rows } = await asSystem.query(`select "version", "text" from "npc_bark" where "gameFile" = $1`, [FILE]);
      expect(rows).toEqual([{ version: 1, text: "Hail." }]);
    } finally {
      await dropTeam(retail);
    }
  });
});
