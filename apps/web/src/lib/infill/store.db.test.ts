/** Needs DATABASE_URL and migrations through 0169 applied. */
import { randomBytes } from "node:crypto";

import { afterAll, afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const file = `quests/test-${randomBytes(6).toString("hex")}.mp3`;
const line = { originalText: "Hail, $c.", text: "Hail, adventurer.", playerGender: null };
vi.mock("@/lib/audio", async (original) => ({
  ...(await original<object>()),
  fileIndex: async () => new Map([[file, lines[0]]]),
}));

/** Every corpus line, where the index above holds one per file. */
const spoken = (lineId: string) => ({
  ...line, lineId, fileName: file.slice("quests/".length, -".mp3".length), questId: 2, generatable: true, npcName: lineId, voice: "orc", questTitle: null,
});
const lines = [spoken("q:2:first"), spoken("q:3:second")];
vi.mock("@/lib/quests/catalogue", async (original) => ({ ...(await original<object>()), corpus: async () => ({ lines }) }));

const { closeDb, queryIn } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const { addClip, infillPage, infillTake, isInfillAudio } = await import("./store");

const sha = () => randomBytes(32).toString("hex");

afterEach(async () => {
  for (const table of ["infill_clip", "take", "line_override"]) {
    await asSystem.query(`delete from "${table}" where "file" = $1`, [file]);
  }
});
afterAll(closeDb);

it("keeps a clip for English's team alone, and serves only audio a clip names", async () => {
  const user = await testUser();
  const lang = await uniqueLang();
  const other = await newTeamIn(lang, true, "test-infill");
  try {
    const [patchedSha256, rawSha256] = [sha(), sha()];
    const clip = await addClip({
      file, takeVersion: 2, race: null, class: "mage", transcript: "Hail, mage.", spans: [{ start: 0, end: 1 }],
      patchedSha256, rawSha256, durationSec: 1.5, createdBy: user.id,
    });
    expect(clip).toMatchObject({ takeVersion: 2, race: null, class: "mage", patchedSha256, rawSha256 });
    expect(await isInfillAudio(patchedSha256)).toBe(true);
    expect(await isInfillAudio(rawSha256)).toBe(true);
    expect(await isInfillAudio(sha())).toBe(false);
    expect(await queryIn(other, `select 1 from "infill_clip" where "file" = $1`, [file])).toEqual([]);
  } finally {
    await dropTeam(other);
    await dropLang(lang);
    await user.cleanup();
  }
});

it("finds a file by any line that shares it", async () => {
  for (const q of ["q:2:first", "q:3:second"]) {
    expect((await infillPage({ kind: "any", state: "any", q, page: 1 })).lines.map((each) => each.file)).toEqual([file]);
  }
  expect((await infillPage({ kind: "any", state: "any", q: "q:4:none", page: 1 })).total).toBe(0);
});

it("has no take for a file no $r or $c line names", async () => {
  expect(await infillTake("quests/none.mp3")).toBeNull();
});

it("says what a take voiced from an override says, not the line its row shows", async () => {
  await asSystem.query(
    `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "spokenHash", "shownText", "teamId")
     values ('quests', 'enUS', $1, 'q:test', 1, true, 'generated', 1, 'said', 'Hail, adventurer.', team_of_lang('enUS'))`,
    [file],
  );
  const override = (hash: string) =>
    asSystem.query(
      `insert into "line_override" ("file", "lineId", "text", "lang", "spokenHashes", "teamId")
       values ($1, 'q:test', 'Greetings, $c.', 'enUS', array[$2], team_of_lang('enUS'))
       on conflict ("teamId", "lang", "file") do update set "spokenHashes" = excluded."spokenHashes"`,
      [file, hash],
    );
  await override("not voiced yet");
  expect((await infillTake(file))?.shown).toBe("Hail, adventurer.");
  await override("said");
  expect((await infillTake(file))?.shown).toBe("Greetings, adventurer.");
});
