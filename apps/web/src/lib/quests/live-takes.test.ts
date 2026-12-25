/**
 * What must move the live takes and the outdated set kept between searches. Each case reads them
 * once first, so an input the memo does not watch answers from before the change and fails.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

const { ALL_TEAMS, closeDb, withTeam } = await import("@/lib/db");
const { asSystem, plainTeam, testUser } = await import("@/lib/teams/testing");
const { audioRelPath, fileIndex } = await import("@/lib/audio");
const { lineIndex } = await import("@/lib/quests/catalogue");
const { fileDefaults } = await import("@/lib/generation/files");
const { spokenHash } = await import("@/lib/generation/spoken-hash");
const { applyPronunciation } = await import("@/lib/generation/pronunciation");
const { SHAPE } = await import("@/lib/generation/speakers/shape");
const { currentConfig, writeRaceTags } = await import("@/lib/generation/settings");
const { getResolution, setDirection, upsertResolution } = await import("@/lib/npc/store");
const { recordVoiceChange } = await import("@/lib/voices/changes");
const { clearOverride, readOverrides, writeOverride } = await import("./overrides");
const { liveQuestTakes, madeByFile, staleQuestTakes } = await import("./live-takes");

// A line no other test file writes takes for: files can share a database.
const LINE = "q:54:accept";
const line = (await lineIndex()).get(LINE)![0];
const file = audioRelPath(line);
const OTHER = "quests/live-takes-test.mp3";

const INSERT = `insert into "take"
    ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "voice", "bytes", "spokenHash",
     "provider", "voiceId", "createdAt", "createdBy", "teamId")
  values ('quests', 'enUS', $1, $2, $3, $4, 'generated', $5, 1, $6, 'elevenlabs', 'test-voice-old', '2020-01-01', $7,
          team_of_lang('enUS'))`;

const values = (version: number, { at = file, current = true, by = null as string | null } = {}) => [
  at, LINE, version, current, line.voice,
  spokenHash(SHAPE.elevenlabs(applyPronunciation(line.text, fileDefaults().rules), undefined)), by,
];

async function stale(index?: Awaited<ReturnType<typeof fileIndex>>): Promise<boolean> {
  const takes = await liveQuestTakes("enUS");
  return (await staleQuestTakes(takes, "enUS", await readOverrides("enUS"), index ?? (await fileIndex()))).has(file);
}

let deposed: string[] = [];

beforeEach(async () => {
  const { rows } = await asSystem.query<{ id: string }>(
    `update "take" set "isCurrent" = false where "source" = 'quests' and "lang" = 'enUS' and "file" = $1 and "isCurrent"
     returning "id"`,
    [file],
  );
  deposed = rows.map((row) => row.id);
});

afterEach(async () => {
  await asSystem.query(`delete from "take" where "file" = any($1) and "version" > 9990`, [[file, OTHER]]);
  await asSystem.query(`update "take" set "isCurrent" = true where "id" = any($1::bigint[])`, [deposed]);
  await clearOverride("enUS", file, null);
});

afterAll(closeDb);

describe("liveQuestTakes", () => {
  it("is the same object until a take changes, then follows a new, a restored and a deleted one", async () => {
    await asSystem.query(INSERT, values(9998, { current: false }));
    const before = await liveQuestTakes("enUS");
    expect(before.voiced.has(file)).toBe(false);
    expect(await liveQuestTakes("enUS")).toBe(before);

    await asSystem.query(INSERT, values(9999));
    expect((await liveQuestTakes("enUS")).takes.get(file)?.version).toBe(9999);

    await asSystem.query(`update "take" set "isCurrent" = false where "file" = $1 and "version" = 9999`, [file]);
    await asSystem.query(`update "take" set "isCurrent" = true where "file" = $1 and "version" = 9998`, [file]);
    expect((await liveQuestTakes("enUS")).takes.get(file)?.version).toBe(9998);

    await asSystem.query(`delete from "take" where "file" = $1 and "version" = 9998`, [file]);
    expect((await liveQuestTakes("enUS")).voiced.has(file)).toBe(false);
  });

  it("follows a take whose transaction commits after a later one, and holds neither up", async () => {
    await withTeam(ALL_TEAMS, async (open) => {
      await open.query(INSERT, values(9999));
      // Would wait for the open transaction if the two shared a locked row.
      await asSystem.query(INSERT, values(9999, { at: OTHER }));
      const between = await liveQuestTakes("enUS");
      expect([between.voiced.has(file), between.voiced.has(OTHER)]).toEqual([false, true]);
    });
    expect((await liveQuestTakes("enUS")).voiced.has(file)).toBe(true);
  });

  it("names a take's author as they are called now", async () => {
    const user = await testUser();
    try {
      await asSystem.query(INSERT, values(9999, { by: user.id }));
      const live = await liveQuestTakes("enUS");
      await madeByFile(live);
      await asSystem.query(`update "user" set "name" = 'Renamed' where "id" = $1`, [user.id]);

      expect((await madeByFile(live)).get(file)).toMatchObject({ authorId: user.id, authorName: "Renamed" });
    } finally {
      await user.cleanup();
    }
    // A deleted account's takes stay, made by nobody.
    expect((await madeByFile(await liveQuestTakes("enUS"))).get(file)?.authorId).toBeNull();
  });
});

describe("staleQuestTakes", () => {
  beforeEach(async () => {
    await asSystem.query(INSERT, values(9999));
    expect(await stale()).toBe(false);
  });

  it("follows an override, set and cleared", async () => {
    await writeOverride("enUS", file, LINE, "Something else entirely.", null);
    expect(await stale()).toBe(true);
    await clearOverride("enUS", file, null);
    expect(await stale()).toBe(false);
  });

  it("is kept when another language's override is written", async () => {
    const read = async () =>
      staleQuestTakes(await liveQuestTakes("enUS"), "enUS", await readOverrides("enUS"), await fileIndex());
    const before = await read();
    await clearOverride("deDE", file, null);
    expect(await read()).toBe(before);
  });

  it("follows the catalogue's text", async () => {
    expect(await stale(new Map([[file, { ...line, text: "Something else entirely." }]]))).toBe(true);
  });

  it("follows a take", async () => {
    await asSystem.query(`update "take" set "spokenHash" = 'other' where "file" = $1 and "version" = 9999`, [file]);
    expect(await stale()).toBe(true);
  });

  it("follows a slot's new voice", async () => {
    try {
      await recordVoiceChange({ lang: "enUS", slot: line.voice, voiceId: "test-voice-new", userId: null });
      expect(await stale()).toBe(true);
    } finally {
      await asSystem.query(`delete from "voice_change" where "voiceId" = 'test-voice-new'`);
    }
  });

  it("follows a race's accent tag", async () => {
    const { raceTags } = await currentConfig("enUS");
    // English's own row: other teams' say nothing of whether this test made it.
    const team = await plainTeam("enUS");
    const { rows: saved } = await asSystem.query(`select 1 from "generation_setting" where "teamId" = $1`, [team]);
    try {
      await writeRaceTags({ ...raceTags, [line.race]: "[pirate accent]" }, null);
      expect(await stale()).toBe(true);
    } finally {
      if (saved.length) await writeRaceTags(raceTags, null);
      else await asSystem.query(`delete from "generation_setting" where "teamId" = $1`, [team]);
    }
  });

  it("follows its NPC's direction", async () => {
    const { npcType: kind, npcId } = line;
    const before = await getResolution("classic", kind, npcId);
    if (!before) {
      await upsertResolution("classic", {
        npcKind: kind, npcId, npcName: null, race: null, gender: null, flavor: null, provenance: "none",
        confirmed: false, doubtful: false, modelFileId: null, sex: null, creatureType: null, build: null,
        note: null, resolvedBy: null,
      });
    }
    // Making the NPC's row moves the catalogue too, which would hide a direction nobody watches.
    expect(await stale()).toBe(false);
    const index = await fileIndex();
    try {
      await setDirection("classic", kind, npcId, "[pirate accent]");
      expect(await stale(index)).toBe(true);
    } finally {
      if (before) await setDirection("classic", kind, npcId, before.direction ?? null);
      else await asSystem.query(`delete from "npc" where "npcKind" = $1 and "npcId" = $2`, [kind, npcId]);
    }
  });
});
