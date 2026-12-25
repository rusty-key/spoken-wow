/** Needs DATABASE_URL and migrations through 0173. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { createReport } from "@/lib/reports/store";

import { asTeam } from "./acting";
import { defaultTeamOf, forgetTeams, gameOf, teamBySlug, teamPlace, teamsOf } from "./store";
import { asSystem, dropTeam, randomLang, systemRows } from "./testing";

let teams: string[] = [];

async function team(lang: Lang, game: Game, name: string): Promise<{ id: string; slug: string }> {
  const slug = `${name}-${randomUUID().slice(0, 8)}`;
  const [{ id }] = await systemRows<{ id: string }>(
    `insert into "team" ("slug", "name", "game") values ($1, $1, $2) returning "id"`,
    [slug, game],
  );
  teams.push(id);
  await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'slug')`, [id, lang]);
  forgetTeams();
  return { id, slug };
}

const setGame = (id: string, game: Game) => asSystem.query(`update "team" set "game" = $2 where "id" = $1`, [id, game]);

afterEach(async () => {
  for (const id of teams) await dropTeam(id);
  teams = [];
});

afterAll(closeDb);

describe("a team's game", () => {
  it("can be set until the team has work", async () => {
    const lang = randomLang();
    const { id } = await team(lang, "classic", "a");
    await setGame(id, "retail");
    await asSystem.query(
      `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes")
       values ($1, 'quests', $2, 'f1', 'q:1:accept', 1, true, 'generated', 10)`,
      [id, lang],
    );
    await expect(setGame(id, "classic")).rejects.toThrow(/keeps its game/);
    // Acting as nobody, which row-level security shows no team's takes.
    await expect(db().query(`update "team" set "game" = 'classic' where "id" = $1`, [id])).rejects.toThrow(/keeps its game/);
  });

  it("keeps Classic's team a language's core team", async () => {
    const lang = randomLang();
    // Named to sort first, as a language's first team would be.
    const retail = await team(lang, "retail", "a");
    const classic = await team(lang, "classic", "b");
    expect((await teamsOf(lang)).map((each) => each.id)).toEqual([classic.id, retail.id]);
    expect((await defaultTeamOf(lang))?.id).toBe(classic.id);
    expect(await teamPlace(lang, retail.id)).toEqual({ lang, team: retail.slug });
    expect(await teamPlace(lang, classic.id)).toEqual({ lang, team: null });
  });

  it("gives a language only Retail voices no core team", async () => {
    const lang = randomLang();
    const retail = await team(lang, "retail", "a");
    expect(await defaultTeamOf(lang)).toBeUndefined();
    expect(await teamBySlug(lang, null)).toBeUndefined();
    expect(await teamPlace(lang, retail.id)).toEqual({ lang, team: retail.slug });
  });

  it("is the reader's", async () => {
    const lang = randomLang();
    const retail = await team(lang, "retail", "a");
    const classic = await team(lang, "classic", "b");
    expect(await asTeam(lang, retail.id, () => gameOf(lang))).toBe("retail");
    expect(await asTeam(lang, classic.id, () => gameOf(lang))).toBe("classic");
    expect(await gameOf(lang)).toBe("classic");
  });

  it("keeps a report naming no team out of Retail's", async () => {
    const lang = randomLang();
    const retail = await team(lang, "retail", "a");
    const first = await team(lang, "classic", "b");
    const second = await team(lang, "classic", "c");
    const line = `q:${randomUUID()}`;
    await createReport({
      source: "quests", lang, lineId: line, target: null, category: "wrong_voice", body: "x",
      userId: null, name: null, email: null, ip: "test-game",
    });
    const rows = await systemRows<{ teamId: string }>(`select "teamId" from "report" where "lineId" = $1`, [line]);
    expect(rows.map((row) => row.teamId).sort()).toEqual([first.id, second.id].sort());
    expect(rows.map((row) => row.teamId)).not.toContain(retail.id);
  });
});
