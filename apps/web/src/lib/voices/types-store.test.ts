/**
 * The types are a game's and each of its teams keeps its own roster over them. Every edit reaches
 * the roster of every team of the game, a voice assignment included, and nothing of the other game's.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";
import { asTeam } from "@/lib/teams/acting";
import { asSystem, dropTeam, newTeamIn, ownTeam, setTeamGame } from "@/lib/teams/testing";
import { GAMES } from "@/lib/game";
import { tableOf } from "@/lib/tables";

import { loadRoster } from "./roster-store";
import { addFlavor, addType, assignVoice, deleteFlavor, deleteType } from "./types-store";

const KEY = `t${Math.floor(Math.random() * 1e9)}`;

let german: Awaited<ReturnType<typeof ownTeam>>;

beforeAll(async () => {
  german = await ownTeam("deDE");
});

afterEach(async () => {
  await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [KEY]);
  for (const game of GAMES) {
    await asSystem.query(`delete from ${tableOf(game, "flavor")} where "race" = $1`, [KEY]);
    await asSystem.query(`delete from ${tableOf(game, "gender")} where "race" = $1`, [KEY]);
    await asSystem.query(`delete from ${tableOf(game, "race")} where "key" = $1`, [KEY]);
  }
  await asSystem.query(`delete from "voice" where "name" = $1 or "name" like $2`, [KEY, `${KEY}-%`]);
  await asSystem.query(`delete from "activity" where "subject" = $1`, [KEY]);
});

afterAll(async () => {
  await german.restore();
  await closeDb();
});

async function teamsWith(voice: string): Promise<string[]> {
  const { rows } = await asSystem.query<{ teamId: string }>(
    `select a."teamId" from "voice_assignment" a join "voice" v on v."teamId" = a."teamId" and v."name" = a."voice"
      where a."voice" = $1 order by 1`,
    [voice],
  );
  return rows.map((row) => row.teamId);
}

describe("types across teams", () => {
  it("adds a type to every team's roster", async () => {
    await addType("classic", KEY, ["male"]);
    expect((await loadRoster("enUS")).voiceFor(KEY, "male", null)).toBe(`${KEY}-male`);
    expect((await loadRoster("deDE")).voiceFor(KEY, "male", null)).toBe(`${KEY}-male`);
    expect(await teamsWith(`${KEY}-male`)).toContain(german.team);
  });

  it("adds and deletes a flavor in every team's roster", async () => {
    await addType("classic", KEY, ["male"]);
    await addFlavor("classic", KEY, "male", "old");
    for (const lang of ["enUS", "deDE"] as const) {
      const roster = await loadRoster(lang);
      expect(roster.voiceFor(KEY, "male", "old")).toBe(`${KEY}-male-old`);
      expect(roster.voiceFor(KEY, "male", null)).toBeNull();
    }
    await deleteFlavor("classic", KEY, "male", "old");
    expect(await teamsWith(`${KEY}-male-old`)).toEqual([]);
  });

  it("deletes a type from every team's roster", async () => {
    await addType("classic", KEY, []);
    await deleteType("classic", KEY);
    expect(await teamsWith(KEY)).toEqual([]);
    expect((await loadRoster("deDE")).hasRace(KEY)).toBe(false);
  });

  it("points every team's combination at a voice, whichever team assigns it", async () => {
    await addType("classic", KEY, ["male"]);
    await assignVoice("classic", KEY, "male", null, "narrator-male");
    expect((await loadRoster("deDE")).voiceFor(KEY, "male", null)).toBe("narrator-male");
    expect((await loadRoster("enUS")).voiceFor(KEY, "male", null)).toBe("narrator-male");
  });

  it("gives every team the new voice of a combination's own", async () => {
    await addType("classic", KEY, ["male"]);
    await assignVoice("classic", KEY, "male", null, "narrator-male");
    await asSystem.query(`delete from "voice" where "name" = $1`, [`${KEY}-male`]);
    await assignVoice("classic", KEY, "male", null, null);
    expect(await teamsWith(`${KEY}-male`)).toContain(german.team);
    expect((await loadRoster("enUS")).voiceFor(KEY, "male", null)).toBe(`${KEY}-male`);
  });
});

describe("types across games", () => {
  let retail: string;
  const retailRoster = () => asTeam("enUS", retail, () => loadRoster("enUS"));

  beforeEach(async () => {
    retail = await newTeamIn("enUS", false);
    await setTeamGame(retail, "retail");
  });
  afterEach(() => dropTeam(retail));

  it("adds a type to its own game's list and rosters alone", async () => {
    await addType("retail", KEY, ["male"]);
    await addFlavor("retail", KEY, "male", "old");
    expect((await retailRoster()).voiceFor(KEY, "male", "old")).toBe(`${KEY}-male-old`);
    expect((await loadRoster("enUS")).hasRace(KEY)).toBe(false);
    expect(await teamsWith(`${KEY}-male-old`)).not.toContain(german.team);
  });

  it("deletes a type from one game and leaves the other's", async () => {
    for (const game of GAMES) await addType(game, KEY, ["male"]);
    await deleteType("classic", KEY);
    expect((await loadRoster("enUS")).hasRace(KEY)).toBe(false);
    expect((await retailRoster()).voiceFor(KEY, "male", null)).toBe(`${KEY}-male`);
  });

  it("maps a voice into a flavor in one game and leaves the other's", async () => {
    for (const game of GAMES) await addType(game, KEY, ["male"]);
    await addFlavor("retail", KEY, "male", "old", "map");
    expect((await retailRoster()).voiceFor(KEY, "male", "old")).toBe(`${KEY}-male`);
    expect((await loadRoster("enUS")).voiceFor(KEY, "male", null)).toBe(`${KEY}-male`);
  });

  it("leaves out an assignment of a type the team's game lacks", async () => {
    await addType("retail", KEY, ["male"]);
    await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, $2, $3, 'male')`, [
      german.team, `${KEY}-male`, KEY,
    ]);
    await asSystem.query(
      `insert into "voice_assignment" ("teamId", "race", "gender", "voice") values ($1, $2, 'male', $3)`,
      [german.team, KEY, `${KEY}-male`],
    );
    const { rows } = await asSystem.query(`select 1 from "voice_assignment" where "teamId" = $1 and "race" = $2`, [german.team, KEY]);
    expect(rows).toEqual([]);
  });
});
