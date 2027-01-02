/**
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";
import { asSystem } from "@/lib/teams/testing";

import type { Submission } from "./contributions";
import { hitFrom, installIdFrom, missingAudioRanking, recordMissingAudio } from "./missing-audio";

const quest = 2_000_000_000 - Math.floor(Math.random() * 1_000_000);
const lineA = `q:${quest}:accept`;
const lineB = `q:${quest}:complete`;
// A language the other suites leave alone, so the ranking holds only this file's rows.
const lang = "ptBR";
const installs = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];

afterEach(async () => {
  await db().query(`delete from "missing_audio_hit" where "installId" = any($1::uuid[])`, [installs]);
  await db().query(`delete from "quest_line" where "lineId" = any($1::text[])`, [[lineA, lineB]]);
});

afterAll(async () => {
  await closeDb();
});

function submission(meta: Record<string, string>): Submission {
  return { source: "quests", key: "k", locale: "enUS", build: "", text: "x", meta, raw: "", dedup: "" };
}

describe("installIdFrom", () => {
  it("takes a v4 UUID, lowercased, and nothing else", () => {
    expect(installIdFrom("3F2504E0-4F89-41D3-9A0C-0305E82C3301")).toBe("3f2504e0-4f89-41d3-9a0c-0305e82c3301");
    expect(installIdFrom("3f2504e0-4f89-11d3-9a0c-0305e82c3301")).toBeNull();
    expect(installIdFrom("x")).toBeNull();
    expect(installIdFrom(7)).toBeNull();
  });
});

describe("hitFrom", () => {
  const known = { kind: "known", lineId: "q:1:accept", variant: 0 } as const;

  it("needs a pack language the site serves, and keeps a well-formed version only", async () => {
    expect(await hitFrom(submission({ pack: "deDE", packVersion: "2.3.0" }), known)).toEqual({
      lineId: "q:1:accept",
      packLang: "deDE",
      packVersion: "2.3.0",
    });
    expect(await hitFrom(submission({ pack: "xxXX" }), known)).toBeNull();
    expect((await hitFrom(submission({ pack: "deDE", packVersion: "a b" }), known))?.packVersion).toBeNull();
  });

  it("counts only a known line filed under its own quest", async () => {
    expect(await hitFrom(submission({ pack: "deDE" }), { kind: "missing" })).toBeNull();
    expect(await hitFrom(submission({ pack: "deDE" }), { ...known, misfiled: true })).toBeNull();
  });
});

describe("missingAudioRanking", () => {
  it("ranks lines by installs and says which the site has voiced", async () => {
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', $2, $1, 'Kill six.', 'Kill six.')`,
      [lineA, quest],
    );
    await recordMissingAudio("classic", installs[0]!, [
      { lineId: lineA, packLang: lang, packVersion: "1.0.0" },
      { lineId: lineB, packLang: lang, packVersion: "1.0.0" },
      // The same line twice in one upload is one row.
      { lineId: lineA, packLang: lang, packVersion: "1.0.0" },
    ]);
    await recordMissingAudio("classic", installs[1]!, [{ lineId: lineA, packLang: lang, packVersion: "none" }]);
    await recordMissingAudio("classic", installs[2]!, [{ lineId: lineA, packLang: "deDE", packVersion: null }]);

    const rows = await missingAudioRanking(lang);
    expect(rows.map(({ lineId, installs, text, voiced }) => ({ lineId, installs, text, voiced }))).toEqual([
      { lineId: lineA, installs: 2, text: "Kill six.", voiced: false },
      { lineId: lineB, installs: 1, text: null, voiced: false },
    ]);
    expect([...rows[0]!.packVersions].sort()).toEqual(["1.0.0", "none"]);
  });

  it("leaves out a TBC line, which is nothing to do until the site voices TBC", async () => {
    // q:8326 is Sunstrider Isle: no Classic extract has it, and only TBC players send it.
    const tbc = "q:8326:accept";
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'contributed', 'accept', 8326, $1, 'Welcome, magister.', 'Welcome, magister.'),
              ($2, 0, 'enUS', 1, true, 'extracted', 'accept', $3, $2, 'Kill six.', 'Kill six.')`,
      [tbc, lineA, quest],
    );
    // The catalogue lists a line through its speakers.
    await db().query(
      `insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "voice")
       values ($1, 0, 'enUS', 1000000, 'creature', 15278, 'Magistrix Erona', 'bloodelf', 'female', 'bloodelf-female')`,
      [tbc],
    );
    await db().query(`insert into "line_client" ("subject", "version") values ('q:8326', '2.5.6')`);
    try {
      await recordMissingAudio("classic", installs[0]!, [
        { lineId: tbc, packLang: lang, packVersion: "1.0.0" },
        { lineId: lineA, packLang: lang, packVersion: "1.0.0" },
      ]);
      expect((await missingAudioRanking(lang)).map((row) => row.lineId)).toEqual([lineA]);
    } finally {
      await db().query(`delete from "line_client" where "subject" = 'q:8326'`);
      await db().query(`delete from "quest_line_speaker" where "lineId" = $1`, [tbc]);
      await db().query(`delete from "quest_line" where "lineId" = $1`, [tbc]);
    }
  });

  it("ranks progress text like any other line", async () => {
    // q:179:progress comes from the seeded corpus, which already lists it through its speakers.
    await db().query(
      `insert into "quest_line"
         ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText")
       values ($1, 0, 'enUS', 1, true, 'extracted', 'accept', $2, $1, 'Kill six.', 'Kill six.')`,
      [lineA, quest],
    );
    await recordMissingAudio("classic", installs[0]!, [
      { lineId: "q:179:progress", packLang: lang, packVersion: "1.0.0" },
      { lineId: "q:179:progress", packLang: lang, packVersion: "1.0.0" },
      { lineId: lineA, packLang: lang, packVersion: "1.0.0" },
    ]);
    await recordMissingAudio("classic", installs[1]!, [{ lineId: "q:179:progress", packLang: lang, packVersion: "1.0.0" }]);
    expect((await missingAudioRanking(lang)).map((row) => row.lineId)).toEqual(["q:179:progress", lineA]);
  });

  describe("for a line spoken in more than one voice", () => {
    const npcs = [quest, quest + 1];
    const plainFile = `quests/${quest}-accept.mp3`;
    const elderFile = `quests/${quest}-accept-tauren-male-elder.mp3`;

    /** The line's file was written in the warrior's voice. */
    async function spokenBy(...flavors: string[]) {
      await asSystem.query(
        `insert into "quest_line"
           ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText", "generatable")
         select $1, 0, "lang", 1, true, 'extracted', 'accept', $2, $3, 'Kill six.', 'Kill six.', true
           from unnest(array['enUS', $4]) as "lang"`,
        [lineA, quest, `${quest}-accept`, lang],
      );
      for (const [index, flavor] of flavors.entries()) {
        await asSystem.query(
          `insert into "quest_line_speaker" ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "flavor", "voice")
           values ($1, 0, 'enUS', $2, 'creature', $3, 'Test Speaker', 'tauren', 'male', 'warrior', 'tauren-male-warrior')`,
          [lineA, 1_900_000_000 + index, npcs[index]],
        );
        await asSystem.query(
          `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance", "confirmed")
           values ('creature', $1, 'tauren', 'male', $2, 'moderator', true)`,
          [npcs[index], flavor],
        );
      }
      await recordMissingAudio("classic", installs[0]!, [{ lineId: lineA, packLang: lang, packVersion: "1.0.0" }]);
    }

    async function take(file: string, lineId: string) {
      await asSystem.query(
        `insert into "take" ("teamId", "source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes")
         values (team_of_lang($1), 'quests', $1, $2, $3, 1, true, 'generated', 100)`,
        [lang, file, lineId],
      );
    }

    const voiced = async () => (await missingAudioRanking(lang)).map((row) => [row.lineId, row.voiced]);

    afterEach(async () => {
      await asSystem.query(`delete from "take" where "file" = any($1::text[])`, [[plainFile, elderFile]]);
      await asSystem.query(`delete from "quest_line_speaker" where "lineId" = $1`, [lineA]);
      await asSystem.query(`delete from "npc" where "npcId" = any($1::int[])`, [npcs]);
    });

    it("counts the take of the only voice that speaks it", async () => {
      await spokenBy("elder");
      expect(await voiced()).toEqual([[lineA, false]]);
      await take(elderFile, `${lineA}~tauren-male-elder`);
      expect(await voiced()).toEqual([[lineA, true]]);
    });

    it("does not count a take in a voice nobody speaks it in any more", async () => {
      await spokenBy("elder");
      await take(plainFile, lineA);
      expect(await voiced()).toEqual([[lineA, false]]);
    });

    it("does not wait for a speaker with no assigned voice", async () => {
      await spokenBy("warrior", "nosuchflavor");
      expect(await voiced()).toEqual([[lineA, false]]);
      await take(plainFile, lineA);
      expect(await voiced()).toEqual([[lineA, true]]);
    });

    // English carries "no-voice" for the whole line; a translation carries no reason at all.
    it.each([null, "no-voice"])("does not wait for a model slot when the line's skipReason is %s", async (skipReason) => {
      await spokenBy("warrior", "warrior");
      await asSystem.query(`update "npc" set "race" = 'model-692', "flavor" = null where "npcId" = $1`, [npcs[1]]);
      await asSystem.query(
        `update "quest_line" set "skipReason" = $2::text, "generatable" = $2::text is null where "lineId" = $1`,
        [lineA, skipReason],
      );
      expect(await voiced()).toEqual([[lineA, false]]);
      await take(plainFile, lineA);
      expect(await voiced()).toEqual([[lineA, true]]);
    });

    it("stays not voiced when no speaker has an assigned voice", async () => {
      await spokenBy("nosuchflavor");
      expect(await voiced()).toEqual([[lineA, false]]);
    });

    it("is voiced only once every voice has a take", async () => {
      await spokenBy("warrior", "elder");
      await take(plainFile, lineA);
      expect(await voiced()).toEqual([[lineA, false]]);
      await take(elderFile, `${lineA}~tauren-male-elder`);
      expect(await voiced()).toEqual([[lineA, true]]);
    });
  });
});
