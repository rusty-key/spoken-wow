/** Needs DATABASE_URL, migrations and the quests corpus; runs real ffmpeg and oggenc, skipped without them. */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const tools = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("oggenc", ["--version"]).status === 0;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "pack-import-"));
process.env.SPOKEN_QUESTS_AUDIO_HISTORY = path.join(root, "audio-history");

const { closeDb } = await import("@/lib/db");
const { fileIndex } = await import("@/lib/audio");
const { asTeam } = await import("@/lib/teams/acting");
const { asSystem, plainTeam } = await import("@/lib/teams/testing");
const { memoryBlobs, sha256Of, useArchiveForTests } = await import("@/lib/blobs/store");
const { importClip, startImport, verdicts } = await import("./store");

const LANG = "enUS";
let team: string;
let files: string[];

/** A second of Ogg Vorbis at `rate`, as a pack ships its clips, or other audio when asked. */
function clip(rate = 44100, codec = "libvorbis", format = "ogg", channels = 1): Buffer {
  const out = path.join(root, `clip-${Math.random().toString(16).slice(2)}.${format}`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=1:sample_rate=${rate}`, "-c:a", codec, "-ac", String(channels), out]);
  return fs.readFileSync(out);
}

const asEnglish = <T>(work: () => Promise<T>) => asTeam(LANG, team, work);
const live = async (file: string) =>
  (await asSystem.query(`select "version", "sha256", "origin", "provider" from "take" where "file" = $1 and "lang" = $2 and "isCurrent"`, [file, LANG])).rows[0];

beforeAll(async () => {
  team = await plainTeam(LANG);
  const index = [...(await fileIndex(LANG)).keys()];
  const start = Math.floor(Math.random() * (index.length - 5));
  files = index.slice(start, start + 4);
});

afterEach(async () => {
  await asSystem.query(`delete from "take" where "file" = any($1) and "lang" = $2`, [files, LANG]);
  await asSystem.query(`delete from "activity" where "subject" = any($1) or "detail"->>'pack' = 'pack-import-test'`, [files]);
});

afterAll(async () => {
  fs.rmSync(root, { recursive: true, force: true });
  await closeDb();
});

async function existing(file: string, data: Buffer, at: string) {
  await asSystem.query(
    `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "createdAt", "teamId", "sha256")
     values ('quests', $1, $2, 'x', 1, true, 'generated', 1, $3, $4, $5)`,
    [LANG, file, at, team, sha256Of(data)],
  );
}

describe("verdicts", () => {
  it("imports a file with no take, and skips none of a file the corpus does not know", async () => {
    const answer = await asEnglish(() =>
      verdicts(LANG, [
        { file: files[0], sha256: "a".repeat(64), modifiedAt: Date.now() },
        { file: "quests/no-such-line.mp3", sha256: "b".repeat(64), modifiedAt: Date.now() },
      ]),
    );
    expect(answer).toEqual(["import", "unmatched"]);
  });

  it("skips the same bytes, and a clip older than the live take", async () => {
    const same = Buffer.from("same");
    await existing(files[0], same, "2026-06-01T00:00:00Z");
    await existing(files[1], Buffer.from("other"), "2026-06-01T00:00:00Z");
    await existing(files[2], Buffer.from("other"), "2026-06-01T00:00:00Z");
    const answer = await asEnglish(() =>
      verdicts(LANG, [
        { file: files[0], sha256: sha256Of(same), modifiedAt: Date.parse("2027-01-01T00:00:00Z") },
        { file: files[1], sha256: "c".repeat(64), modifiedAt: Date.parse("2026-01-01T00:00:00Z") },
        { file: files[2], sha256: "d".repeat(64), modifiedAt: Date.parse("2027-01-01T00:00:00Z") },
      ]),
    );
    expect(answer).toEqual(["skip", "skip", "import"]);
  });
});

describe("verdicts on a pack the site built", () => {
  it("skips a clip that is the live take's own encoding", async () => {
    const master = Buffer.from("site master");
    const encoded = "e".repeat(64);
    await existing(files[0], master, "2026-06-01T00:00:00Z");
    await asSystem.query(
      `insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
       values ('quests', $1, 'ogg-q0-44k', $2, 1, 1) on conflict do nothing`,
      [sha256Of(master), encoded],
    );
    try {
      const answer = await asEnglish(() => verdicts(LANG, [{ file: files[0], sha256: encoded, modifiedAt: Date.parse("2027-01-01T00:00:00Z") }]));
      expect(answer).toEqual(["skip"]);
    } finally {
      await asSystem.query(`delete from "take_encoding" where "sha256" = $1`, [sha256Of(master)]);
    }
  });
});

describe.skipIf(!tools)("importClip", () => {
  let restore: () => void = () => {};
  afterEach(() => restore());

  const send = (file: string, data: Buffer, importId = "00000000-0000-4000-8000-000000000001", modifiedAt = Date.now()) =>
    asEnglish(() => importClip(LANG, { file, data, modifiedAt, importId, actorId: null }));

  it("makes the clip the file's live take, imported", async () => {
    const result = await send(files[0], clip());
    expect(result).toEqual({ verdict: "import", version: 1 });
    expect(await live(files[0])).toMatchObject({ version: 1, origin: "imported", provider: "import" });
  });

  it("upload re-checks the skip rule", async () => {
    // The check said import; a take was made on the site before the clip arrived.
    await existing(files[1], Buffer.from("voiced on the site"), new Date().toISOString());
    const result = await send(files[1], clip(), undefined, Date.parse("2026-01-01T00:00:00Z"));
    expect(result.verdict).toBe("skip");
    expect(await live(files[1])).toMatchObject({ version: 1, origin: "generated" });
  });

  it("refuses a clip that is not Ogg Vorbis, and keeps nothing", async () => {
    const result = await send(files[2], clip(44100, "libmp3lame", "mp3"));
    expect(result.error).toMatch(/not .*Ogg Vorbis|mp3/);
    expect(await live(files[2])).toBeUndefined();
  });

  it("answers unmatched for a file the corpus does not know", async () => {
    expect((await send("quests/no-such-line.mp3", clip())).verdict).toBe("unmatched");
  });

  it("ships a plain-profile clip as it came", async () => {
    restore = useArchiveForTests(memoryBlobs(), "dual");
    const data = clip();
    await asSystem.query(`delete from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    await send(files[3], data);
    const { rows } = await asSystem.query(`select "encodedSha256" from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    expect(rows).toEqual([{ encodedSha256: sha256Of(data) }]);
  });

  it("re-encodes a stereo clip, though its rate is the pack's", async () => {
    restore = useArchiveForTests(memoryBlobs(), "dual");
    const data = clip(44100, "libvorbis", "ogg", 2);
    await asSystem.query(`delete from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    await send(files[3], data);
    const { rows } = await asSystem.query(`select "encodedSha256" from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].encodedSha256).not.toBe(sha256Of(data));
  });

  it("re-encodes a clip at another rate", async () => {
    restore = useArchiveForTests(memoryBlobs(), "dual");
    const data = clip(22050);
    await asSystem.query(`delete from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    await send(files[3], data);
    const { rows } = await asSystem.query(`select "encodedSha256" from "take_encoding" where "sha256" = $1`, [sha256Of(data)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].encodedSha256).not.toBe(sha256Of(data));
  });
});

describe.skipIf(!tools)("startImport", () => {
  it("logs one import that its takes fold under", async () => {
    const importId = await asEnglish(() => startImport(LANG, "pack-import-test", 1, null));
    await asEnglish(() => importClip(LANG, { file: files[0], data: clip(), modifiedAt: Date.now(), importId, actorId: null }));
    const { rows } = await asSystem.query(
      `select "kind", "detail"->>'importId' as "importId" from "activity"
        where "detail"->>'pack' = 'pack-import-test' or ("subject" = $1 and "kind" = 'take.imported') order by "id"`,
      [files[0]],
    );
    expect(rows).toEqual([
      { kind: "import.quests", importId },
      { kind: "take.imported", importId },
    ]);
  });
});
