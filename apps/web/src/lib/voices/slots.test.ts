import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { hasNarration, NARRATOR_VOICE } from "@/lib/generation/narration";
import { corpus } from "@/lib/quests/catalogue";
import { asSystem } from "@/lib/teams/testing";

import { isVoiceSlot, slots } from "./slots";
import { loadRoster } from "./roster-store";

describe("slots", () => {
  it("lists the roster", async () => {
    const names = (await slots("enUS")).map((s) => s.name);
    expect(names).toContain("orc-male-shady");
    expect(names).toContain("narrator-male");
    // A name becomes a path segment: dash-joined lowercase words and digits, as migration 0071's
    // voice table checks. A genderless type's voice has no gender in its name.
    for (const name of names) expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it("offers a voice the corpus does not speak yet, so it can be cloned first", async () => {
    // A voice of its own: every roster voice speaks once contributions reach it.
    const type = "tsilentslot";
    await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
    await asSystem.query(
      `insert into "voice" ("name", "race", "gender", "teamId")
       values ($1, $1, '', team_of_lang('enUS'))`,
      [type],
    );
    await asSystem.query(
      `insert into "voice_assignment" ("race", "voice", "teamId") values ($1, $1, team_of_lang('enUS'))`,
      [type],
    );
    try {
      const slot = (await slots("enUS")).find((s) => s.name === type);
      expect(slot).toEqual({ name: type, race: type, gender: null, lineCount: 0, npcCount: 0 });
    } finally {
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "name" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    }
    // A race-gender with flavors is offered by its flavors, never bare.
    expect((await slots("enUS")).map((s) => s.name)).not.toContain("skybourneelf-female");
  });

  it("leaves out a voice nothing is read by, as a type's bare voice once it has flavors", async () => {
    const type = "tbareslot";
    await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
    await asSystem.query(`insert into "flavor" ("race", "gender", "flavor") values ($1, null, 'earth')`, [type]);
    await asSystem.query(
      `insert into "voice" ("name", "race", "gender", "teamId")
       values ($1, $2, '', team_of_lang('enUS')), ($2, $2, '', team_of_lang('enUS'))`,
      [`${type}-earth`, type],
    );
    await asSystem.query(
      `insert into "voice_assignment" ("race", "flavor", "voice", "teamId") values ($1, 'earth', $2, team_of_lang('enUS'))`,
      [type, `${type}-earth`],
    );
    try {
      const names = (await slots("enUS")).map((s) => s.name);
      expect(names).toContain(`${type}-earth`);
      expect(names).not.toContain(type);
      expect(await isVoiceSlot(type, "enUS")).toBe(false);
    } finally {
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "race" = $1`, [type]);
      await asSystem.query(`delete from "flavor" where "race" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    }
  });

  it("is the roster's voices something is read by, and the narrator", async () => {
    const roster = await loadRoster("enUS");
    const read = new Set(roster.data.assignments.map((a) => a.voice));
    const names = (await slots("enUS")).map((s) => s.name);
    expect(names).toContain(NARRATOR_VOICE);
    expect([...names].sort()).toEqual(roster.voiceNames.filter((name) => read.has(name) || name === NARRATOR_VOICE).sort());
  });

  it("orders alphabetically", async () => {
    const names = (await slots("enUS")).map((s) => s.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it("counts the lines only that language has, and the ones it has yet to translate", async () => {
    // A type of its own, on koKR's roster alone, speaking a line English never had and an
    // English line koKR has not translated, which English keeps for a second content patch.
    // A third line koKR has translated but cannot voice counts nowhere, though English can.
    const type = "tkokronly";
    const npcId = 2_090_000_001;
    const lineId = `q:${npcId}:accept`;
    const untranslated = `q:${npcId}:complete`;
    const unvoiceable = `q:${npcId}:progress`;
    const lineIds = [lineId, untranslated, unvoiceable];
    // `ord` is unique per language, so each speaker row takes its own.
    let ord = npcId;
    const addLine = (id: string, variant: number, lang: string, source: string, text: string, generatable = true) =>
      asSystem.query(
        `insert into "quest_line"
           ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
            "questTitle", "fileName", "text", "originalText", "generatable")
         values ($1, $2, $3, 1, true, $4, $5, $6, 'A Test Quest', $7, $8, $8, $9)`,
        [id, variant, lang, lang === "enUS" ? "extracted" : "contributed", source, npcId, `${npcId}-${source}`, text, generatable],
      );
    const addSpeaker = (id: string, variant: number, lang: string) =>
      asSystem.query(
        `insert into "quest_line_speaker"
           ("lineId", "variant", "lang", "ord", "npcType", "npcId", "npcName", "race", "gender", "flavor", "voice")
         values ($1, $2, $3, $4, 'creature', $5, 'Test Speaker', $6, '', null, $6)`,
        [id, variant, lang, ord++, npcId, type],
      );
    try {
      await asSystem.query(`insert into "race" ("key") values ($1)`, [type]);
      await asSystem.query(
        `insert into "voice" ("name", "race", "gender", "teamId") values ($1, $1, '', team_of_lang('koKR'))`,
        [type],
      );
      await asSystem.query(
        `insert into "voice_assignment" ("race", "voice", "teamId") values ($1, $1, team_of_lang('koKR'))`,
        [type],
      );
      await asSystem.query(
        `insert into "npc" ("npcKind", "npcId", "race", "gender", "flavor", "provenance", "confirmed")
         values ('creature', $1, $2, null, null, 'moderator', true)`,
        [npcId, type],
      );
      await addLine(lineId, 0, "koKR", "accept", "늑대 가죽 여섯 장을 가져오게.");
      await addSpeaker(lineId, 0, "koKR");
      for (const variant of [0, 1]) {
        await addLine(untranslated, variant, "enUS", "complete", "Well done.");
        await addSpeaker(untranslated, variant, "enUS");
      }
      await addLine(unvoiceable, 0, "enUS", "progress", "Any luck?");
      await addLine(unvoiceable, 0, "koKR", "progress", "$X 찾았나?", false);
      await addSpeaker(unvoiceable, 0, "enUS");
      const slot = (await slots("koKR")).find((s) => s.name === type);
      expect(slot).toEqual({ name: type, race: type, gender: null, lineCount: 2, npcCount: 1 });
    } finally {
      await asSystem.query(`delete from "quest_line_speaker" where "lineId" = any($1)`, [lineIds]);
      await asSystem.query(`delete from "quest_line" where "lineId" = any($1)`, [lineIds]);
      await asSystem.query(`delete from "npc" where "npcId" = $1`, [npcId]);
      await asSystem.query(`delete from "voice_assignment" where "race" = $1`, [type]);
      await asSystem.query(`delete from "voice" where "name" = $1`, [type]);
      await asSystem.query(`delete from "race" where "key" = $1`, [type]);
    }
  });

  it("counts only generatable lines", async () => {
    // At most one count per generatable line, plus the narrator's for each line it reads into.
    const lines = (await corpus()).lines;
    const ceiling =
      lines.filter((l) => l.generatable).length +
      lines.filter((l) => hasNarration(l.text) && l.voice !== NARRATOR_VOICE).length;
    const total = (await slots("enUS")).reduce((sum, s) => sum + s.lineCount, 0);
    expect(total).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(ceiling);
    expect(lines.some((l) => !l.generatable)).toBe(true);
  });
});

describe("isVoiceSlot", () => {
  it("accepts every derived slot", async () => {
    for (const slot of (await slots("enUS"))) expect(await isVoiceSlot(slot.name, "enUS")).toBe(true);
  });

  it("refuses anything outside the set", async () => {
    expect(await isVoiceSlot("orc-mail", "enUS")).toBe(false);
    expect(await isVoiceSlot("", "enUS")).toBe(false);
  });

  // These are the reason the check is set membership rather than a regex: a slot name
  // becomes a path segment, so a traversal must fail on the same code path as a typo.
  it("refuses path traversal", async () => {
    expect(await isVoiceSlot("../audio", "enUS")).toBe(false);
    expect(await isVoiceSlot("../../etc/passwd", "enUS")).toBe(false);
    expect(await isVoiceSlot("/etc/passwd", "enUS")).toBe(false);
    expect(await isVoiceSlot("orc-male/../..", "enUS")).toBe(false);
    expect(await isVoiceSlot("orc-male%2f..", "enUS")).toBe(false);
  });
});
