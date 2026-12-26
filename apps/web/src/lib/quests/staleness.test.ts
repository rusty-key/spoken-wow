/**
 * Against a real Postgres, because what is being tested is a comparison against a column the
 * generation path wrote - and the interesting case is the column being null.
 *
 * Needs DATABASE_URL and migrations applied:
 *   docker compose up -d postgres && deploy/bin/migrate.sh "$PWD/web"
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const { closeDb } = await import("@/lib/db");
const { asSystem } = await import("@/lib/teams/testing");
const { audioRelPath, fileIndex } = await import("@/lib/audio");
const { lineIndex } = await import("@/lib/quests/catalogue");
const { fileDefaults, takeHash } = await import("@/lib/generation/files");
const { spokenHash } = await import("@/lib/generation/spoken-hash");
const { applyPronunciation } = await import("@/lib/generation/pronunciation");
const { accentTagged } = await import("@/lib/generation/narration");
const { currentConfig } = await import("@/lib/generation/settings");
const { clearOverride, writeOverride } = await import("./overrides");
const { getResolution, setDirection, upsertResolution } = await import("@/lib/npc/store");
const { SHAPE } = await import("@/lib/generation/speakers/shape");
const { staleFiles } = await import("./staleness");
const { recordVoiceChange } = await import("@/lib/voices/changes");

/**
 * Deliberately not one of regenerate.test.ts's fixture lines. Test files run in parallel
 * against one database, and two files taking turns owning the same mp3's version rows is a
 * flake that only shows up under load.
 */
const LINE = "q:33:accept";
const file = audioRelPath((await lineIndex()).get(LINE)![0]);

/** What generation would send this line's provider right now. */
async function currentHash(provider: "elevenlabs" | "fish" | "fish-s3" = "elevenlabs"): Promise<string> {
  const line = (await fileIndex()).get(file)!;
  return spokenHash(SHAPE[provider](applyPronunciation(line.text, fileDefaults().rules), undefined));
}

async function liveTake(hash: string | null, provider: "elevenlabs" | "fish" = "elevenlabs", modelId: string | null = null) {
  await asSystem.query(
    `insert into "take"
       ("source", "file", "version", "isCurrent", "origin", "lineId", "voice", "bytes",
        "spokenHash", "provider", "modelId", "teamId")
     values ('quests', $1, 9999, true, 'generated', $2, 'human-male-standard', 1, $3, $4, $5, team_of_lang('enUS'))`,
    [file, LINE, hash, provider, modelId],
  );
}

beforeAll(async () => {
  try {
    await asSystem.query(`select 1 from "take" limit 1`);
  } catch (error) {
    throw new Error(
      "staleness.test.ts needs a migrated database. Run:\n" +
        '  docker compose up -d postgres && deploy/bin/migrate.sh "$PWD/web"\n' +
        String(error),
    );
  }
});

/**
 * A real take of this line may already be live in whatever database `pnpm test` is pointed
 * at, and only one row per file may claim to be current. So the incumbent stands aside for
 * the duration and is put back afterwards - the same courtesy regenerate.test.ts extends.
 */
let deposed: number[] = [];

beforeEach(async () => {
  const { rows } = await asSystem.query<{ id: string }>(
    `update "take" set "isCurrent" = false
      where "source" = 'quests' and "file" = $1 and "isCurrent"
     returning "id"`,
    [file],
  );
  deposed = rows.map((r) => Number(r.id));
});

afterEach(async () => {
  await asSystem.query(
    `delete from "take" where "source" = 'quests' and "file" = $1 and "version" = 9999`,
    [file],
  );
  if (deposed.length > 0) {
    await asSystem.query(`update "take" set "isCurrent" = true where "id" = any($1::bigint[])`, [
      deposed,
    ]);
  }
  await clearOverride("enUS", file, null);
});

afterAll(async () => {
  await closeDb();
});

describe("staleFiles", () => {
  it("says nothing is stale when the live take matches the current text", async () => {
    await liveTake(await currentHash());
    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("catches a take made before the text was rewritten", async () => {
    await liveTake(await currentHash());
    await writeOverride("enUS", file, LINE, "Something else entirely.", null);

    expect(await staleFiles([file])).toEqual(new Set([file]));
  });

  it("clears once a take is made from the new text", async () => {
    await writeOverride("enUS", file, LINE, "Something else entirely.", null);
    await liveTake(spokenHash(applyPronunciation("Something else entirely.", fileDefaults().rules)));

    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("treats an unknown hash as fresh, because null means unknown and not unchanged", async () => {
    // Version 0 is audio this project inherited; every take from before migration 0006 is the
    // same. Calling those stale would mark most of the store on a claim nothing supports.
    await liveTake(null);
    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("judges a fish.audio take by what fish.audio would be sent", async () => {
    await liveTake(await currentHash("fish"), "fish");
    expect(await staleFiles([file])).toEqual(new Set());

    await writeOverride("enUS", file, LINE, "Something else entirely.", null);
    expect(await staleFiles([file])).toEqual(new Set([file]));
  });

  it("judges an S3 take by what S3 would be sent, which keeps the paragraph break S2 is cut at", async () => {
    expect(await currentHash("fish-s3")).not.toBe(await currentHash("fish"));
    await liveTake(await currentHash("fish-s3"), "fish", "s3-pro-free");
    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("leaves an S2 take current when S3 would be sent the line differently", async () => {
    await liveTake(await currentHash("fish"), "fish", "s2.1-pro-free");
    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("catches a fish.audio take of several voices made as one request, and clears with one made after", async () => {
    const text = "Excellent.\n\n<He opens the note.>\n\nThere we are.";
    await writeOverride("enUS", file, LINE, text, null);
    const shaped = SHAPE.fish(applyPronunciation(text, fileDefaults().rules), undefined);

    await liveTake(spokenHash(shaped), "fish");
    expect(await staleFiles([file])).toEqual(new Set([file]));

    await asSystem.query(`delete from "take" where "file" = $1 and "version" = 9999`, [file]);
    await liveTake(takeHash(shaped, "fish", (await fileIndex()).get(file)!.voice, {}, undefined), "fish");
    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("catches a take made before its NPC had a direction, and clears with one made after", async () => {
    const { npcType: kind, npcId, text } = (await fileIndex()).get(file)!;
    const pirate = (words: string, provider: "elevenlabs" | "fish" = "elevenlabs") =>
      spokenHash(SHAPE[provider](applyPronunciation(words, fileDefaults().rules), undefined, { npc: "[pirate accent]" }));
    const before = await getResolution("classic", kind, npcId);
    if (!before) {
      await upsertResolution("classic", {
        npcKind: kind, npcId, npcName: null, race: null, gender: null, flavor: null, provenance: "none",
        confirmed: false, doubtful: false, modelFileId: null, sex: null, creatureType: null, build: null,
        note: null, resolvedBy: null,
      });
    }
    try {
      await liveTake(await currentHash());
      await setDirection("classic", kind, npcId, "[pirate accent]");
      expect(await staleFiles([file])).toEqual(new Set([file]));

      await asSystem.query(`delete from "take" where "source" = 'quests' and "file" = $1 and "version" = 9999`, [file]);
      await liveTake(pirate(text));
      expect(await staleFiles([file])).toEqual(new Set());

      // An override saved now predicts the take it will be spoken with, direction and all.
      await writeOverride("enUS", file, LINE, "Something else entirely.", null);
      const { rows } = await asSystem.query<{ spokenHashes: string[] }>(
        `select "spokenHashes" from "line_override" where "file" = $1 and "lang" = 'enUS'`,
        [file],
      );
      for (const provider of ["elevenlabs", "fish"] as const) {
        expect(rows[0].spokenHashes).toContain(pirate("Something else entirely.", provider));
      }
    } finally {
      if (before) await setDirection("classic", kind, npcId, before.direction ?? null);
      else await asSystem.query(`delete from "npc" where "npcKind" = $1 and "npcId" = $2`, [kind, npcId]);
    }
  });

  it("judges by the index a caller hands it", async () => {
    await liveTake(await currentHash());
    const line = (await fileIndex()).get(file)!;

    const changed = new Map([[file, { ...line, text: "Something else entirely." }]]);

    expect(await staleFiles([file], "enUS", undefined, changed)).toEqual(new Set([file]));
  });

  it("gives an override the hash a fresh take of it carries, by either provider", async () => {
    await writeOverride("enUS", file, LINE, "Something else entirely.", null);
    const { rows } = await asSystem.query<{ spokenHashes: string[] }>(
      `select "spokenHashes" from "line_override" where "file" = $1 and "lang" = 'enUS'`,
      [file],
    );
    for (const provider of ["elevenlabs", "fish"] as const) {
      const hash = spokenHash(SHAPE[provider](applyPronunciation("Something else entirely.", fileDefaults().rules), undefined));
      expect(rows[0].spokenHashes).toContain(hash);
    }
  });

  it("says nothing about a file with no take at all", async () => {
    expect(await staleFiles([file])).toEqual(new Set());
    expect(await staleFiles([])).toEqual(new Set());
  });
});

/**
 * A dwarf line, for the race the committed config gives an accent direction.
 *
 * Its own file and its own fixtures, for the reason LINE gives: two describes sharing an
 * mp3's version rows flake under parallel test files.
 */
const DWARF_LINE = "q:48:complete";
const dwarfFile = audioRelPath((await lineIndex()).get(DWARF_LINE)![0]);

describe("a race with an accent tag", () => {
  let deposedDwarf: number[] = [];

  beforeEach(async () => {
    const { rows } = await asSystem.query<{ id: string }>(
      `update "take" set "isCurrent" = false
        where "source" = 'quests' and "file" = $1 and "isCurrent"
       returning "id"`,
      [dwarfFile],
    );
    deposedDwarf = rows.map((r) => Number(r.id));
  });

  afterEach(async () => {
    await asSystem.query(
      `delete from "take" where "source" = 'quests' and "file" = $1 and "version" = 9999`,
      [dwarfFile],
    );
    if (deposedDwarf.length > 0) {
      await asSystem.query(`update "take" set "isCurrent" = true where "id" = any($1::bigint[])`, [
        deposedDwarf,
      ]);
    }
  });

  async function dwarfTake(hash: string) {
    await asSystem.query(
      `insert into "take"
         ("source", "file", "version", "isCurrent", "origin", "lineId", "voice", "bytes",
          "spokenHash", "teamId")
       values ('quests', $1, 9999, true, 'generated', $2, 'dwarf-male-grim', 1, $3, team_of_lang('enUS'))`,
      [dwarfFile, DWARF_LINE, hash],
    );
  }

  function tagged(text: string): string {
    return accentTagged(text, { dwarf: "[Scottish accent]" }.dwarf);
  }

  // The tag is part of the string that was sent, so a take made with it must compare equal to
  // what would be sent now - otherwise every dwarf line is stale forever rather than once.
  it("leaves a take made with the tag alone", async () => {
    const line = (await fileIndex()).get(dwarfFile)!;
    await dwarfTake(spokenHash(tagged(applyPronunciation(line.text, fileDefaults().rules))));

    expect((await currentConfig()).raceTags.dwarf).toBe("[Scottish accent]");
    expect(await staleFiles([dwarfFile])).toEqual(new Set());
  });

  it("catches a take made before the race had a tag", async () => {
    const line = (await fileIndex()).get(dwarfFile)!;
    await dwarfTake(spokenHash(applyPronunciation(line.text, fileDefaults().rules)));

    expect(await staleFiles([dwarfFile])).toEqual(new Set([dwarfFile]));
  });
});

describe("a slot given a new voice", () => {
  const SLOT = "human-male-standard";

  async function voicedTake(voiceId: string, createdAt: string, provider: "elevenlabs" | "fish" = "elevenlabs") {
    await asSystem.query(
      `insert into "take"
         ("source", "file", "version", "isCurrent", "origin", "lineId", "voice", "bytes",
          "spokenHash", "provider", "voiceId", "createdAt", "teamId")
       values ('quests', $1, 9999, true, 'generated', $2, $3, 1, $4, $5, $6, $7, team_of_lang('enUS'))`,
      [file, LINE, SLOT, await currentHash(provider), provider, voiceId, createdAt],
    );
  }

  afterEach(async () => {
    await asSystem.query(`delete from "voice_change" where "lang" = 'enUS' and "slot" = $1 and "voiceId" like 'test-voice-%'`, [SLOT]);
  });

  it("outdates a take voiced before the change in another voice", async () => {
    await voicedTake("test-voice-old", "2020-01-01");
    await recordVoiceChange({ lang: "enUS", slot: SLOT, voiceId: "test-voice-new", userId: null });

    expect(await staleFiles([file])).toEqual(new Set([file]));
  });

  it("leaves a take in the voice the slot went back to", async () => {
    await voicedTake("test-voice-new", "2020-01-01");
    await recordVoiceChange({ lang: "enUS", slot: SLOT, voiceId: "test-voice-new", userId: null });

    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("leaves a take voiced after the change, whoever's voice made it", async () => {
    await recordVoiceChange({ lang: "enUS", slot: SLOT, voiceId: "test-voice-new", userId: null });
    await voicedTake("test-voice-members-own", new Date(Date.now() + 60_000).toISOString());

    expect(await staleFiles([file])).toEqual(new Set());
  });

  it("leaves a fish.audio take, which has its own reference", async () => {
    await voicedTake("test-voice-fish", "2020-01-01", "fish");
    await recordVoiceChange({ lang: "enUS", slot: SLOT, voiceId: "test-voice-new", userId: null });

    expect(await staleFiles([file])).toEqual(new Set());
  });
});
