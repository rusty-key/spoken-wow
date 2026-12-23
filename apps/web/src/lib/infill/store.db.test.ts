/**
 * Needs DATABASE_URL and migrations through 0169 applied.
 */
import { randomBytes } from "node:crypto";

import { afterAll, afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { closeDb, queryIn } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const { addClip, infillTake, isInfillAudio } = await import("./store");

const file = `quests/test-${randomBytes(6).toString("hex")}.mp3`;
const sha = () => randomBytes(32).toString("hex");

afterEach(async () => {
  await asSystem.query(`delete from "infill_clip" where "file" = $1`, [file]);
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

it("has no take for a file no $r or $c line names", async () => {
  expect(await infillTake(file)).toBeNull();
});
