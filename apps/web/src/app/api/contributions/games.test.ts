/**
 * Uploads and reports from Retail's client, against a real Postgres: they must land in Retail's
 * tables and teams, and leave Classic's alone. Needs DATABASE_URL and migrations through 0175.
 */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("next/server", () => ({ after: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => (session.user ? session : null) } } }));

import { actingContribution } from "@/lib/contributions/acting";
import { resolveContribution, resolveContributions } from "@/lib/contributions/accept";
import { checksum } from "@/lib/contributions/envelope";
import { contributionPlace } from "@/lib/contributions/store";
import { closeDb } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { upsertResolution } from "@/lib/npc/store";
import { deleteLine } from "@/lib/lines/delete";
import { clearIgnore, forgetIgnores, readIgnores, writeIgnore } from "@/lib/quests/ignores";
import { addSpeaker } from "@/lib/quests/speakers";
import { createReport, listReports, reportGame } from "@/lib/reports/store";
import { readingGame } from "@/lib/reports/reading";
import { tableOf } from "@/lib/tables";
import { asTeam } from "@/lib/teams/acting";
import { splitVoiceActors } from "@/lib/teams/split";
import { forgetTeams, gameOf } from "@/lib/teams/store";
import { asSystem, dropLang, dropTeam, systemRows, testUser, uniqueLang } from "@/lib/teams/testing";

import { POST as sendMany } from "./batch/route";
import { POST as sendOne } from "./route";

const ip = `203.0.113.${Math.floor(Math.random() * 200) + 20}`;
const mark = randomUUID();
const BUILDS: Record<Game, string> = { classic: "1.60.1/69913", retail: "12.0.7/68800" };

let lang: Lang;
let teams: Record<Game, string>;
let slugs: Record<Game, string>;

async function newTeam(game: Game, kind = "ai", voices: Lang = lang): Promise<{ id: string; slug: string }> {
  const slug = `games-${game}-${randomUUID().slice(0, 8)}`;
  const [{ id }] = await systemRows<{ id: string }>(
    `insert into "team" ("slug", "name", "game", "kind") values ($1, $1, $2, $3) returning "id"`,
    [slug, game, kind],
  );
  await asSystem.query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, $2, 'slug')`, [id, voices]);
  forgetTeams();
  return { id, slug };
}

/** A voice for human men, without which no accept may write a line. */
async function giveVoice(team: string): Promise<void> {
  await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, 'human-male', 'human', 'male')`, [team]);
  await asSystem.query(
    `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice")
     select $1, 'human', 'male', "flavor", 'human-male' from "voice_assignment"
      where "race" = 'human' and "gender" = 'male' and "flavor" = 'standard' limit 1`,
    [team],
  );
}

const inGame = <T>(game: Game, work: () => Promise<T>) => asTeam(lang, teams[game], work);

beforeEach(async () => {
  lang = await uniqueLang();
  const [classic, retail] = [await newTeam("classic"), await newTeam("retail")];
  teams = { classic: classic.id, retail: retail.id };
  slugs = { classic: classic.slug, retail: retail.slug };
});

afterEach(async () => {
  for (const game of ["classic", "retail"] as const) {
    await asSystem.query(`delete from ${tableOf(game, "contribution")} where "ip" = $1 or "text" like $2`, [ip, `%${mark}%`]);
    await asSystem.query(`delete from ${tableOf(game, "npc_sighting")} where "npcId" = 1999991234`);
    await asSystem.query(`delete from ${tableOf(game, "quest_line")} where "lang" = $1`, [lang]);
  }
  await asSystem.query(`delete from "contribution_hit" where "ip" = $1`, [ip]);
  await asSystem.query(`delete from "line_ignore" where "lineId" like $1`, [`%${mark}%`]);
  await asSystem.query(`delete from "line_override" where "lang" = $1`, [lang]);
  for (const team of Object.values(teams)) await dropTeam(team);
  await dropLang(lang);
});

afterAll(closeDb);

function envelope(game: Game, words: string): string {
  const body = `!SPOKEN1 quests\naddon=SpokenQuests/3.20.0\nbuild=${BUILDS[game]}\nlocale=enUS\nnpc=1999991234 Tester\nkind=creature\ntext<<\n${words} ${mark}\n>>\n`;
  return `${body}sum=${checksum(body)}\n`;
}

function post(path: string, body: unknown): Request {
  return new Request(`https://example.com${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": ip },
    body: JSON.stringify(body),
  });
}

async function sentTo(game: Game): Promise<{ id: number; text: string }[]> {
  return systemRows(`select "id", "text" from ${tableOf(game, "contribution")} where "text" like $1 order by "id"`, [`%${mark}%`]);
}

describe("an upload", () => {
  it("goes to the game of the client that wrote it", async () => {
    expect((await sendOne(post("/api/contributions", { envelope: envelope("retail", "One") }))).status).toBe(200);
    expect(await sentTo("classic")).toEqual([]);
    expect((await sentTo("retail")).map((row) => row.text)).toEqual([`One ${mark}`]);
  });

  it("splits a file holding both games' lines", async () => {
    const response = await sendMany(
      post("/api/contributions/batch", {
        envelopes: [envelope("retail", "Same"), envelope("classic", "Same"), envelope("retail", "Other")],
      }),
    );
    expect(await response.json()).toMatchObject({ ok: true, accepted: 3, refused: {} });
    expect(await sentTo("classic")).toHaveLength(1);
    expect(await sentTo("retail")).toHaveLength(2);
  });
});

describe("a contribution", () => {
  it("can be acted on only in its own game", async () => {
    const [{ id }] = await systemRows<{ id: number }>(
      `insert into ${tableOf("retail", "contribution")} ("source", "key", "locale", "build", "text", "meta", "raw", "dedup", "ip")
       values ('quests', $1, $2, $3, $1, '{}', '', $1, $4) returning "id"`,
      [`k ${mark}`, lang, BUILDS.retail, ip],
    );
    expect(await contributionPlace(id)).toEqual({ game: "retail", locale: lang });
    expect(await inGame("retail", () => actingContribution(id))).toEqual({ game: "retail", locale: lang });
    expect(await inGame("classic", () => actingContribution(id))).toBeNull();
  });
});

describe("accepting", () => {
  it("writes a Retail quest beside Classic's of the same id, into a game with no text yet", async () => {
    const user = await testUser("test-games");
    const questId = 1_999_000_000 + Math.floor(Math.random() * 900_000);
    const line = async (game: Game) =>
      systemRows<{ text: string }>(
        `select "text" from ${tableOf(game, "quest_line")} where "questId" = $1 and "lang" = $2 and "isCurrent"`,
        [questId, lang],
      );
    try {
      await asSystem.query(
        `insert into ${tableOf("classic", "quest_line")}
           ("lineId", "lang", "variant", "version", "isCurrent", "source", "questId", "text", "originalText", "fileName", "generatable", "origin")
         values ($1, $2, 0, 1, true, 'accept', $3, 'Classic words.', 'Classic words.', $4, true, 'edited')`,
        [`q:${questId}:accept`, lang, questId, `${questId}-accept`],
      );
      await giveVoice(teams.retail);
      await upsertResolution("retail", {
        npcKind: "creature", npcId: 1999991234, npcName: "Tester", race: "human", gender: "male", flavor: "standard",
        provenance: "moderator", confirmed: true, doubtful: false, modelFileId: null, sex: null, creatureType: null,
        build: null, note: null, resolvedBy: null,
      });
      const [{ id }] = await systemRows<{ id: number }>(
        `insert into ${tableOf("retail", "contribution")} ("source", "key", "locale", "build", "text", "meta", "raw", "dedup", "ip")
         values ('quests', $1, $2, $3, $4, $5, '', $1, $6) returning "id"`,
        [`q:${questId}:accept ${mark}`, lang, BUILDS.retail, `Retail words ${mark}.`,
         { quest: String(questId), event: "accept", npc: "1999991234 Tester", kind: "creature", title: "T" }, ip],
      );
      const outcomes = await inGame("retail", () => resolveContributions("retail", [id], "accepted", user.id));
      expect(outcomes.get(id)).toEqual(expect.objectContaining({ ok: true }));
      expect(await line("retail")).toEqual([{ text: `Retail words ${mark}.` }]);
      expect(await line("classic")).toEqual([{ text: "Classic words." }]);
    } finally {
      for (const game of ["classic", "retail"] as const) {
        await asSystem.query(`delete from ${tableOf(game, "quest_line_speaker")} where "npcId" = 1999991234`);
        await asSystem.query(`delete from ${tableOf(game, "quest_line")} where "questId" = $1`, [questId]);
        await asSystem.query(`delete from ${tableOf(game, "entity_name")} where "entityId" in ($1, '1999991234')`, [String(questId)]);
        await asSystem.query(`delete from ${tableOf(game, "npc")} where "npcId" = 1999991234`);
      }
      await user.cleanup();
    }
  });
});

describe("an English line of a type only Retail's team has a voice for", () => {
  const race = `t${randomUUID().slice(0, 8)}`;
  const voice = `${race}-male`;
  const npcIds = [1999991235, 1999991236];
  const questId = 1_998_000_000 + Math.floor(Math.random() * 900_000);
  const moment = `q:${questId}:accept`;
  let team: string;
  const asRetail = <T>(work: () => Promise<T>) => asTeam(BASE_LANG, team, work);

  beforeEach(async () => {
    team = (await newTeam("retail", "ai", BASE_LANG)).id;
    await asSystem.query(`insert into "race" ("key") values ($1)`, [race]);
    await asSystem.query(`insert into "gender" ("race", "gender") values ($1, 'male')`, [race]);
    await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, $2, $3, 'male')`, [team, voice, race]);
    await asSystem.query(
      `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice") values ($1, $2, 'male', null, $3)`,
      [team, race, voice],
    );
    for (const npcId of npcIds) {
      await upsertResolution("retail", {
        npcKind: "creature", npcId, npcName: "Tester", race, gender: "male", flavor: null,
        provenance: "moderator", confirmed: true, doubtful: false, modelFileId: null, sex: null, creatureType: null,
        build: null, note: null, resolvedBy: null,
      });
    }
  });

  afterEach(async () => {
    const names = [String(questId), ...npcIds.map(String)];
    await asSystem.query(
      `with "gone" as (delete from ${tableOf("retail", "quest_line_speaker")} where "npcId" = any($1::int[]) returning "lineId")
       delete from ${tableOf("retail", "quest_line")} where "lineId" in (select "lineId" from "gone")`,
      [npcIds],
    );
    await asSystem.query(`delete from ${tableOf("retail", "npc")} where "npcId" = any($1::int[])`, [npcIds]);
    await asSystem.query(`delete from ${tableOf("retail", "entity_name")} where "entityId" = any($1::text[])`, [names]);
    await dropTeam(team);
    await asSystem.query(`delete from "gender" where "race" = $1`, [race]);
    await asSystem.query(`delete from "race" where "key" = $1`, [race]);
  });

  async function sent(npcId: number, meta: Record<string, string>): Promise<number> {
    const [{ id }] = await systemRows<{ id: number }>(
      `insert into ${tableOf("retail", "contribution")} ("source", "key", "locale", "build", "text", "meta", "raw", "dedup", "ip")
       values ('quests', $1, 'enUS', $2, $3, $4, '', $1, $5) returning "id"`,
      [`${npcId} ${JSON.stringify(meta)} ${mark}`, BUILDS.retail, `Void words ${mark}.`,
       { npc: `${npcId} Tester`, kind: "creature", ...meta }, ip],
    );
    return id;
  }

  const speakers = () =>
    systemRows<{ npcId: number; race: string; voice: string }>(
      `select "npcId", "race", "voice" from ${tableOf("retail", "quest_line_speaker")}
        where "npcId" = any($1::int[]) order by "npcId"`,
      [npcIds],
    );

  it("accepts its quest, and lets an admin add another such speaker", async () => {
    const user = await testUser("test-games");
    try {
      const id = await sent(npcIds[0], { quest: String(questId), event: "accept", title: "T" });
      expect(await asRetail(() => resolveContribution("retail", id, "accepted", user.id))).toMatchObject({ ok: true });
      expect(await speakers()).toEqual([{ npcId: npcIds[0], race, voice }]);

      const added = await asRetail(() =>
        addSpeaker("retail", BASE_LANG, { moment, npcType: "creature", npcId: npcIds[1], addedBy: user.id }),
      );
      expect(added).toMatchObject({ ok: true });
      expect(await speakers()).toEqual(npcIds.map((npcId) => ({ npcId, race, voice })));
    } finally {
      await asSystem.query(`delete from ${tableOf("retail", "quest_line_speaker")} where "npcId" = $1`, [npcIds[1]]);
      await user.cleanup();
    }
  });

  it("names its speaker by the oldest English team, whichever team or language accepts", async () => {
    const user = await testUser("test-games");
    const older = (await newTeam("retail", "ai", BASE_LANG)).id;
    const family = `${race}b`;
    const shared = { race: family, voice: `${family}-male` };
    try {
      await asSystem.query(`update "team" set "createdAt" = '2000-01-01' where "id" = $1`, [older]);
      forgetTeams();
      await asSystem.query(`insert into "voice" ("teamId", "name", "race", "gender") values ($1, $2, $3, 'male')`, [older, shared.voice, family]);
      await asSystem.query(
        `insert into "voice_assignment" ("teamId", "race", "gender", "flavor", "voice") values ($1, $2, 'male', null, $3)`,
        [older, race, shared.voice],
      );
      const greeting = await sent(npcIds[0], {});
      expect(await asRetail(() => resolveContribution("retail", greeting, "accepted", user.id))).toMatchObject({ ok: true });
      const quest = await sent(npcIds[0], { quest: String(questId), event: "accept", title: "T" });
      expect(await asRetail(() => resolveContribution("retail", quest, "accepted", user.id))).toMatchObject({ ok: true });
      const added = await inGame("retail", () =>
        addSpeaker("retail", lang, { moment, npcType: "creature", npcId: npcIds[1], addedBy: user.id }),
      );
      expect(added).toMatchObject({ ok: true });
      expect(await speakers()).toEqual([npcIds[0], npcIds[0], npcIds[1]].map((npcId) => ({ npcId, ...shared })));

      // The other team's moderator lands on the same greeting.
      const again = await sent(npcIds[1], {});
      expect(
        await asTeam(BASE_LANG, older, () => resolveContribution("retail", again, "accepted", user.id)),
      ).toMatchObject({ ok: true });
      const lines = await systemRows(
        `select distinct "lineId" from ${tableOf("retail", "quest_line_speaker")}
          where "npcId" = any($1::int[]) and "lineId" like 'g:%'`,
        [npcIds],
      );
      expect(lines).toHaveLength(1);
    } finally {
      await dropTeam(older);
      await user.cleanup();
    }
  });

  it("accepts its greeting, and finds it again for the same words", async () => {
    const user = await testUser("test-games");
    try {
      const [first, second] = [await sent(npcIds[0], {}), await sent(npcIds[1], {})];
      for (const id of [first, second]) {
        expect(await asRetail(() => resolveContribution("retail", id, "accepted", user.id))).toMatchObject({ ok: true });
      }
      expect(await speakers()).toEqual(npcIds.map((npcId) => ({ npcId, race, voice })));
      const lines = await systemRows(
        `select distinct "lineId" from ${tableOf("retail", "quest_line_speaker")} where "npcId" = any($1::int[])`,
        [npcIds],
      );
      expect(lines).toHaveLength(1);
    } finally {
      await user.cleanup();
    }
  });
});

describe("a report", () => {
  const report = (game: Game, category: "wrong_voice" | "typo", packTeam?: string) =>
    createReport({
      source: "quests", game, lang, lineId: `q:${mark}`, target: null, category: category === "typo" ? "wrong_text" : category,
      body: "x", userId: null, name: null, email: null, ip,
      context: packTeam ? { fields: { packTeam }, text: null } : null,
    });
  const teamsOfReports = async () =>
    (await systemRows<{ teamId: string }>(`select "teamId" from "report" where "lineId" = $1`, [`q:${mark}`])).map((r) => r.teamId);

  it("naming Retail goes to Retail's team", async () => {
    await report("retail", "wrong_voice");
    expect(await teamsOfReports()).toEqual([teams.retail]);
  });

  it("is of its pack's game, whatever its address says", async () => {
    const context = { fields: { packTeam: slugs.retail }, text: null };
    expect(await reportGame(lang, null, context)).toBe("retail");
    expect(await reportGame(lang, "retail", null)).toBe("retail");
    expect(await reportGame(lang, null, null)).toBe("classic");
  });

  it("about the words is read by its own game's text maintainers", async () => {
    await report("retail", "typo");
    expect(await inGame("retail", () => listReports("open", "all", "all", null, lang))).toHaveLength(1);
    expect(await inGame("classic", () => listReports("open", "all", "all", null, lang))).toHaveLength(0);
  });
});

describe("an address with ?game=", () => {
  it("reads as the game's team, for somebody in none", async () => {
    expect(await readingGame(lang, "retail", () => gameOf(lang))).toBe("retail");
    expect(await readingGame(lang, null, () => gameOf(lang))).toBe("classic");
  });

  it("reads nothing where the game has no team", async () => {
    await asSystem.query(`delete from "team_language" where "teamId" = $1`, [teams.retail]);
    forgetTeams();
    expect(await readingGame(lang, "retail", () => gameOf(lang))).toBeNull();
  });
});

describe("a line both games have", () => {
  const lineId = `q:${mark}:accept`;

  it("is not ignored in Retail by Classic's shared ignores", async () => {
    await writeIgnore(lineId, "tally", null);
    expect((await inGame("classic", () => readIgnores(lang))).has(lineId)).toBe(true);
    expect((await inGame("retail", () => readIgnores(lang))).has(lineId)).toBe(false);
    // Nor lifted from there.
    await inGame("retail", () => clearIgnore(lineId, lang, null));
    forgetIgnores();
    expect((await inGame("classic", () => readIgnores(lang))).has(lineId)).toBe(true);
  });

  it("keeps the other game's text and overrides when deleted", async () => {
    for (const game of ["classic", "retail"] as const) {
      await asSystem.query(
        `insert into ${tableOf(game, "quest_line")}
           ("lineId", "lang", "variant", "version", "isCurrent", "source", "text", "originalText", "fileName", "generatable", "origin")
         values ($1, $2, 0, 1, true, 'accept', 'x', 'x', $1, true, 'edited')`,
        [lineId, lang],
      );
      await asSystem.query(
        `insert into "line_override" ("teamId", "lang", "file", "lineId", "text") values ($1, $2, $3, $3, 'y')`,
        [teams[game], lang, lineId],
      );
    }
    const user = await testUser("test-games");
    try {
      await inGame("retail", () => deleteLine({ source: "quests", lineId, lang, by: user.id }));
    } finally {
      await user.cleanup();
    }
    const left = async (game: Game) => ({
      lines: (await systemRows(`select 1 from ${tableOf(game, "quest_line")} where "lineId" = $1`, [lineId])).length,
      overrides: (await systemRows(`select 1 from "line_override" where "teamId" = $1`, [teams[game]])).length,
    });
    expect(await left("retail")).toEqual({ lines: 0, overrides: 0 });
    expect(await left("classic")).toEqual({ lines: 1, overrides: 1 });
  });
});

describe("moving voice actors", () => {
  it("refuses a team of the other game", async () => {
    const voices = await newTeam("retail", "va");
    try {
      await expect(splitVoiceActors(lang, teams.classic, voices.id, "nobody")).rejects.toThrow(/different games/);
    } finally {
      await dropTeam(voices.id);
    }
  });
});
