/** Needs DATABASE_URL and migrations through 0175. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDb, db, withTeam, ALL_TEAMS } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { addGrants, grantsOf, removeGrant, viewersIn } from "@/lib/grants/store";
import { createReport } from "@/lib/reports/store";

import { asTeam } from "./acting";
import { addToLanguage, setGame as moveToGame } from "./admin";
import { foundTeam } from "./found";
import { defaultTeamOf, forgetTeams, gameOf, ownerOf, teamBySlug, teamPlace, teamsOf } from "./store";
import { asSystem, dropLang, dropTeam, randomLang, systemRows, testUser, uniqueLang } from "./testing";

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

  it("starts its roster over when it changes, without the other game's voices", async () => {
    const lang = randomLang();
    const { id } = await team(lang, "retail", "a");
    const admin = await testUser();
    await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, 'orc-male', 'orc', 'male')`, [id]);
    await asSystem.query(
      `insert into "voice_assignment" ("teamId", "race", "gender", "voice") values ($1, 'orc', 'male', 'orc-male')`,
      [id],
    );
    const read = (of: string) =>
      systemRows(`select "race", "gender", "flavor", "voice" from "voice_assignment" where "teamId" = ${of} order by 1, 2, 3`);
    await moveToGame(id, "retail", admin.id);
    expect(await read(`'${id}'`)).toHaveLength(1);
    await moveToGame(id, "classic", admin.id);
    expect(await read(`'${id}'`)).toEqual(await read(`team_of_lang('enUS')`));
    await admin.cleanup();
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
    expect(await ownerOf(lang)).toBeUndefined();
    expect(await gameOf(lang)).toBe("classic");
    expect(await asTeam(lang, retail.id, () => ownerOf(lang))).toBe(retail.id);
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
      source: "quests", game: "classic", lang, lineId: line, target: null, category: "wrong_voice", body: "x",
      userId: null, name: null, email: null, ip: "test-game",
    });
    const rows = await systemRows<{ teamId: string }>(`select "teamId" from "report" where "lineId" = $1`, [line]);
    expect(rows.map((row) => row.teamId).sort()).toEqual([first.id, second.id].sort());
    expect(rows.map((row) => row.teamId)).not.toContain(retail.id);
  });

  it("keeps plain packs, Classic's folders, out of Retail", async () => {
    const lang = randomLang();
    const plain = `insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'plain')`;
    const retail = await team(randomLang(), "retail", "a");
    await expect(asSystem.query(plain, [retail.id, lang])).rejects.toThrow(/plain packs are Classic's/);
    const classic = await team(randomLang(), "classic", "b");
    await asSystem.query(plain, [classic.id, lang]);
    await expect(setGame(classic.id, "retail")).rejects.toThrow(/plain packs are Classic's/);
  });

  it("copies NPC directions only to a team of the same game", async () => {
    const lang = randomLang();
    const npcId = 900_000_000 + Math.floor(Math.random() * 99_999_999);
    const from = await team(lang, "retail", "a");
    const same = await team(lang, "retail", "b");
    const other = await team(lang, "classic", "c");
    try {
      await asSystem.query(
        `insert into "retail"."npc" ("npcKind", "npcId", "provenance", "confirmed") values ('creature', $1, 'none', false)`,
        [npcId],
      );
      await asSystem.query(
        `insert into "retail"."npc_direction_locale" ("teamId", "lang", "npcKind", "npcId", "direction")
         values ($1, $2, 'creature', $3, '[slow]')`,
        [from.id, lang, npcId],
      );
      for (const to of [same, other]) await asSystem.query(`select copy_team_settings($1, $2, $3)`, [from.id, to.id, lang]);
      const copied = await systemRows<{ teamId: string }>(
        `select "teamId" from "retail"."npc_direction_locale" where "npcId" = $1
         union all select "teamId" from "public"."npc_direction_locale" where "npcId" = $1`,
        [npcId],
      );
      expect(copied.map((row) => row.teamId).sort()).toEqual([from.id, same.id].sort());
    } finally {
      await asSystem.query(`delete from "retail"."npc" where "npcId" = $1`, [npcId]);
    }
  });
});

describe("Retail's text maintainers", () => {
  let lang: Lang;
  let user: Awaited<ReturnType<typeof testUser>>;

  beforeEach(async () => {
    lang = await uniqueLang();
    user = await testUser("game-text");
  });

  afterEach(async () => {
    await user.cleanup();
    for (const id of teams) await dropTeam(id);
    teams = [];
    await dropLang(lang);
  });

  const held = async () => (await grantsOf(user.id)).map((grant) => grant.capability);

  it("look after Retail's text alone", async () => {
    const classic = await team(lang, "classic", "a");
    const retail = await team(lang, "retail", "b");
    await addGrants(user.id, lang, ["text"], user.id, { team: retail.id });
    expect(await asTeam(lang, retail.id, held)).toEqual(["text"]);
    expect(await asTeam(lang, classic.id, held)).toEqual([]);
    expect(await held()).toEqual([]);
    expect([...(await asTeam(lang, retail.id, () => viewersIn(lang))).keys()]).toEqual([user.id]);
    expect([...(await asTeam(lang, classic.id, () => viewersIn(lang))).keys()]).toEqual([]);
    // A previous release reads every row of this one as Classic's.
    expect(await systemRows(`select 1 from "public"."language_grant" where "userId" = $1`, [user.id])).toEqual([]);

    await asTeam(lang, classic.id, () => removeGrant(user.id, lang, "text", user.id));
    expect(await asTeam(lang, retail.id, held)).toEqual(["text"]);
    await asTeam(lang, retail.id, () => removeGrant(user.id, lang, "text", user.id));
    expect(await asTeam(lang, retail.id, held)).toEqual([]);
  });

  it("start with the admin of a language's first Retail team", async () => {
    await team(lang, "classic", "a");
    const found = (name: string, adminId: string) =>
      withTeam(ALL_TEAMS, (client) =>
        foundTeam(
          client,
          { lang, language: null, team: { slug: null, name }, adminId, official: false, game: "retail" },
          adminId,
        ),
      );
    const first = await found("Retail one", user.id);
    teams.push(first.teamId);
    expect([...first.granted].sort()).toEqual(["admin", "text"]);
    const other = await testUser("game-second");
    try {
      const second = await found("Retail two", other.id);
      teams.push(second.teamId);
      expect(second.granted).toEqual(["admin"]);
    } finally {
      await other.cleanup();
    }
  });
});

describe("a Retail team", () => {
  let lang: Lang;
  let user: Awaited<ReturnType<typeof testUser>>;

  beforeEach(async () => {
    lang = await uniqueLang();
    user = await testUser("game-join");
  });

  afterEach(async () => {
    for (const id of teams) await dropTeam(id);
    teams = [];
    await user.cleanup();
    await dropLang(lang);
  });

  it("joins only a language that has a Classic team", async () => {
    const retail = await team(randomLang(), "retail", "a");
    await expect(addToLanguage(lang, retail.id, user.id)).rejects.toThrow(/already has a Classic team/);
    await team(lang, "classic", "b");
    await addToLanguage(lang, retail.id, user.id);
    expect((await teamsOf(lang)).map((each) => each.game)).toEqual(["classic", "retail"]);
  });

  it("is refused by name when its team already has plain packs", async () => {
    const classic = await team(randomLang(), "classic", "a");
    await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'plain')`, [classic.id, lang]);
    await expect(moveToGame(classic.id, "retail", user.id)).rejects.toMatchObject({ status: 409 });
  });
});
