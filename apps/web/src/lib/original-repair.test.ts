/**
 * The proof that moving a direction changes no recording's state runs against a real Postgres.
 *
 * Needs DATABASE_URL, migrations applied and the corpus imported.
 */
import { afterAll, describe, expect, it } from "vitest";

import { fileIndex } from "@/lib/audio";
import { closeDb } from "@/lib/db";
import { shapedText, takeHash } from "@/lib/generation/files";
import { npcDirections } from "@/lib/generation/npc-direction";
import { currentConfig } from "@/lib/generation/settings";
import { spokenHash } from "@/lib/generation/spoken-hash";
import { planMove, repairShown } from "@/lib/original-repair";
import { hasDrifted } from "@/lib/quests/override-drift";
import { clearOverride, readOverrides, writeOverride } from "@/lib/quests/overrides";
import { staleFiles } from "@/lib/quests/staleness";
import { saveQuestText } from "@/lib/quests/text";
import { keepLanguage } from "@/lib/quests/keep-language";
import { asSystem, systemRows, testUser } from "@/lib/teams/testing";

describe("planMove", () => {
  const text = "[calm] Geht, $gHerr:Dame;.";
  it("gives a team with no override what it speaks now, in its reader's words", () => {
    const { words, overrides } = planMove(text, "f", [], [{ team: "a", override: null }]);
    expect(words).toBe("Geht, $gHerr:Dame;.");
    expect(overrides).toEqual([{ team: "a", step: "write", text: "[calm] Geht, Dame.", originalHash: spokenHash(words) }]);
  });

  it("keeps a team's own override, as seen where it was and flagged where it was", () => {
    const { words, overrides } = planMove("[calm] Geht.", null, [], [
      { team: "a", override: { text: "Los.", originalHash: spokenHash("[calm] Geht.") } },
      { team: "b", override: { text: "Los.", originalHash: "older" } },
      { team: "c", override: { text: "Los.", originalHash: null } },
    ]);
    expect(overrides.map((o) => [o.step, o.text, o.originalHash])).toEqual([
      ["mark", "Los.", spokenHash(words)],
      ["leave", "Los.", "older"],
      ["leave", "Los.", null],
    ]);
  });
});

describe("repairShown", () => {
  it("drops a cue's words with their times, one time left per word", () => {
    expect(repairShown("[tired, slow] Go now. [sighs] Please.", [0, 0, 0.5, 0.9, 1.4, 2], [])).toEqual({
      text: "Go now. Please.",
      times: [0.5, 0.9, 2],
    });
  });

  it("times a word after a cue inside quotes by the word", () => {
    expect(repairShown('"[sussurrando] Non qui," disse.[ride]', [0, 0.4, 0.8, 1.1], [])).toEqual({
      text: '"Non qui," disse.',
      times: [0.4, 0.8, 1.1],
    });
  });

  it("keeps the game's own brackets and their times, and drops times that never fitted", () => {
    const text = "[Le parole sono sbiadite] Via.";
    expect(repairShown(text, [0, 1, 2, 3, 4], ["[The words are faded] Go."])).toEqual({ text, times: [0, 1, 2, 3, 4] });
    expect(repairShown("[calmo] Via ora.", [0, 1], [])).toEqual({ text: "Via ora.", times: null });
  });
});

describe("a voiced line whose direction moves", () => {
  const LANG = "koKR";
  keepLanguage(LANG);
  afterAll(closeDb);

  it("keeps its recording current and its override unflagged, and would not without the override", async () => {
    const original = "[calm] 가시오, $N.";
    const [line] = await systemRows<{ lineId: string; fileName: string }>(
      `insert into "quest_line" ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId", "fileName", "text", "originalText", "generatable")
       select e."lineId", 0, $1, 1, true, 'edited', e."source", e."questId", e."fileName", $2, e."originalText", true
         from "quest_line" e
        where e."lang" = 'enUS' and e."isCurrent" and e."source" = 'accept' and e."variant" = 0 and e."lineId" !~ ':[mf]$'
          and not exists (select 1 from "quest_line" k where k."lang" = $1 and k."lineId" like e."lineId" || '%')
        order by e."lineId" desc limit 1
       returning "lineId", "fileName"`,
      [LANG, original],
    );
    const file = `quests/${line.fileName}.mp3`;
    const { id: user, cleanup } = await testUser("test-repair");
    try {
      const speaks = (await fileIndex(LANG)).get(file)!;
      const [{ raceTags }, directionOf] = await Promise.all([currentConfig(LANG), npcDirections(LANG)]);
      const npc = directionOf(speaks);
      const hash = takeHash(shapedText(original, LANG, speaks, "elevenlabs", raceTags, npc), "elevenlabs", speaks.voice, raceTags, npc);
      await asSystem.query(
        `insert into "take" ("source", "lang", "file", "version", "isCurrent", "origin", "lineId", "bytes", "spokenHash", "provider", "teamId")
         values ('quests', $1, $2, 9999, true, 'generated', $3, 1, $4, 'elevenlabs', team_of_lang($1))`,
        [LANG, file, line.lineId, hash],
      );
      expect(await staleFiles([file], LANG)).toEqual(new Set());

      const { words, overrides } = planMove(original, null, [], [{ team: "only", override: null }]);
      await saveQuestText({ lineId: line.lineId, variant: 0, lang: LANG, text: words, editedBy: user });
      await writeOverride(LANG, file, line.lineId, overrides[0].text, user);

      expect(await staleFiles([file], LANG)).toEqual(new Set());
      expect(hasDrifted((await readOverrides(LANG)).get(file), words)).toBe(false);
      expect((await readOverrides(LANG)).get(file)?.originalHash).toBe(overrides[0].originalHash);

      await clearOverride(LANG, file, user);
      expect(await staleFiles([file], LANG)).toEqual(new Set([file]));
    } finally {
      await asSystem.query(`delete from "take" where "lang" = $1 and "file" = $2 and "version" = 9999`, [LANG, file]);
      await asSystem.query(`delete from "line_override" where "lang" = $1 and "file" = $2`, [LANG, file]);
      await asSystem.query(`delete from "activity" where "actorId" = $1`, [user]);
      await cleanup();
    }
  });
});
