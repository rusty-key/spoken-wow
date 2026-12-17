/**
 * What an upload answers while its pack encoding fails or hangs. The probe and the encoder are
 * stand-ins, so this runs without ffmpeg; store.test.ts covers both for real.
 *
 * Needs DATABASE_URL and migrations applied.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "recordings-encode-"));
process.env.SPOKEN_QUESTS_AUDIO_HISTORY = path.join(root, "audio-history");

const encode = vi.hoisted(() => ({ recording: vi.fn() }));

vi.mock("./probe", () => ({ probeRecording: async () => ({ format: "ogg", durationSec: 1 }) }));
vi.mock("@/lib/takes/encode", () => ({ encodeRecordingForPack: encode.recording }));

const { closeDb } = await import("@/lib/db");
const { asTeam } = await import("@/lib/teams/acting");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const { memoryBlobs, useArchiveForTests } = await import("@/lib/blobs/store");
const { commitRecording } = await import("./store");

let user: Awaited<ReturnType<typeof testUser>>;
let lang: string;
let va: string;
let unarchive: () => void;

beforeAll(async () => {
  user = await testUser("recording-encode");
});

beforeEach(async () => {
  encode.recording.mockReset();
  unarchive = useArchiveForTests(memoryBlobs(), "r2");
  lang = await uniqueLang();
  va = await newTeamIn(lang, false, "commit-encode", "va");
});

afterEach(async () => {
  unarchive();
  try {
    await asSystem.query(`delete from "recording" where "teamId" = $1`, [va]);
    await asSystem.query(`delete from "activity" where "lang" = $1`, [lang]);
    await dropTeam(va);
  } finally {
    await dropLang(lang);
  }
});

afterAll(async () => {
  await user.cleanup();
  fs.rmSync(root, { recursive: true, force: true });
  await closeDb();
});

const upload = () =>
  asTeam(lang, va, () =>
    commitRecording({
      source: "quests",
      lang,
      file: "quests/commit-encode.mp3",
      lineId: "q:1:accept",
      data: Buffer.from(`OggS ${Math.random()}`),
      originalName: null,
      credit: "Ada",
      createdBy: user.id,
      agreementId: null,
    }),
  );

describe("an upload for a voice actor team", () => {
  it("is saved and answered though its encoding fails", async () => {
    encode.recording.mockRejectedValue(new Error("encoder broke"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await upload()).toMatchObject({ recording: { version: 1 } });
      await vi.waitFor(() => expect(logged).toHaveBeenCalled());
    } finally {
      logged.mockRestore();
    }
  });

  it("is answered before its encoding finishes, which runs as the team it was saved under", async () => {
    let finish = () => {};
    encode.recording.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    try {
      expect(await upload()).toMatchObject({ recording: { version: 1 } });
      expect(encode.recording).toHaveBeenCalledWith(expect.objectContaining({ file: "quests/commit-encode.mp3", version: 1 }), va);
    } finally {
      finish();
    }
  });
});
