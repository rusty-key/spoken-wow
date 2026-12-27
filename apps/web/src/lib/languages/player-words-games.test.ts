/** One game's player words are not the other's. Needs DATABASE_URL and migrations through 0186. */
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";

import { closeDb } from "@/lib/db";
import { shapedText } from "@/lib/generation/files";
import type { Game } from "@/lib/game";
import type { Lang, PlayerWords } from "@/lib/lang";
import { playerWordsOf } from "@/lib/player-words";
import { corpusAround } from "@/lib/quests/catalogue";
import { tableOf } from "@/lib/tables";
import { asTeam } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, dropLang, dropTeam, newTeamIn, systemRows, testUser, uniqueLang } from "@/lib/teams/testing";
import { isVoiceable } from "@/lib/text-gate";

import { forgetLanguages, loadLanguages } from "./catalogue";
import { setPlayerWords } from "./store";

const words = (name: string): PlayerWords => ({ m: { name, race: name }, f: { name, race: name } });

let lang: Lang;
let classic: string;
let retail: string;
let user: Awaited<ReturnType<typeof testUser>>;

beforeEach(async () => {
  lang = await uniqueLang();
  user = await testUser("player-words-games");
  classic = await newTeamIn(lang, false, "words-classic");
  retail = await newTeamIn(lang, false, "words-retail");
  await asSystem.query(`update "team" set "game" = 'retail' where "id" = $1`, [retail]);
  forgetTeams();
});

afterEach(async () => {
  for (const team of [classic, retail]) {
    await asSystem.query(`delete from "activity" where "teamId" = $1`, [team]);
    await dropTeam(team);
  }
  await dropLang(lang);
  await user.cleanup();
  forgetTeams();
  forgetLanguages();
  await loadLanguages();
});

afterAll(closeDb);

const save = async (team: string, name: string | null) => {
  await asTeam(lang, team, () => setPlayerWords(lang, name === null ? null : words(name), user.id));
  forgetLanguages();
  await loadLanguages();
};

const said = (game: Game) => playerWordsOf(lang, game)?.m.name ?? null;

it("starts Retail's empty, and keeps each game's from the other's maintainers", async () => {
  await save(classic, "avventuriero");
  expect([said("classic"), said("retail")]).toEqual(["avventuriero", null]);

  await save(retail, "campione");
  expect([said("classic"), said("retail")]).toEqual(["avventuriero", "campione"]);

  await save(classic, null);
  expect([said("classic"), said("retail")]).toEqual([null, "campione"]);

  expect(
    await systemRows(`select "teamId", "detail"->>'after' as "after" from "activity" where "kind" = 'text.player_words' and "lang" = $1 order by "id"`, [lang]),
  ).toEqual([
    { teamId: classic, after: "avventuriero / avventuriero" },
    { teamId: retail, after: "campione / campione" },
  ]);
});

it("voices and gates a line in its own game's words", async () => {
  await save(classic, "avventuriero");
  const line = { voice: "human-male-standard", playerGender: null, lang, skipReason: null };
  const send = (game: Game) => shapedText("Ciao, $N.", lang, { ...line, game }, "elevenlabs", {}, undefined);
  expect(send("classic")).toContain("avventuriero");
  expect(isVoiceable({ ...line, game: "classic" }, "Ciao, $N.")).toBe(true);
  expect(isVoiceable({ ...line, game: "retail" }, "Ciao, $N.")).toBe(false);

  await save(retail, "campione");
  expect(send("retail")).toContain("campione");
  expect(send("classic")).toContain("avventuriero");
});

it("marks the catalogue's Retail lines as Retail's, and leaves Classic's unmarked", async () => {
  const questId = 970_000_000 + Math.floor(Math.random() * 9_999_999);
  const lineId = `q:${questId}:accept`;
  const games = [["classic", classic], ["retail", retail]] as const;
  try {
    for (const [game] of games) {
      await asSystem.query(
        `insert into ${tableOf(game, "quest_line")}
           ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText", "generatable")
         values ($1, 0, $2, 1, true, 'contributed', 'accept', $3, $4, 'Ciao, $N.', 'Ciao, $N.', true)`,
        [lineId, lang, questId, `${questId}-accept`],
      );
      await asSystem.query(
        `insert into ${tableOf(game, "quest_line_speaker")}
           ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
         values ($1, 0, $2, 1, 'creature', 1, 'Test', 'human', 'male', 'human-male-standard')`,
        [lineId, lang],
      );
    }
    for (const [game, team] of games) {
      const { lines } = await asTeam(lang, team, () => corpusAround(lang, { questId }));
      expect(lines.map((line) => line.game)).toEqual([game === "retail" ? "retail" : undefined]);
    }
  } finally {
    for (const [game] of games) {
      for (const table of ["quest_line_speaker", "quest_line"] as const) {
        await asSystem.query(`delete from ${tableOf(game, table)} where "lineId" = $1`, [lineId]);
      }
    }
  }
});
