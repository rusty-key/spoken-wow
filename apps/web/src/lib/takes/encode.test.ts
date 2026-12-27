/** Runs real ffmpeg and oggenc, which is where this goes wrong; skipped without them. */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const has = (tool: string, flag: string) => {
  try {
    execFileSync(tool, [flag], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const tools = has("ffmpeg", "-version") && has("oggenc", "--version");

// A recording from before hashes is read from the volume; this keeps it off the real one.
const history = fs.mkdtempSync(path.join(os.tmpdir(), "encode-history-"));
process.env.SPOKEN_QUESTS_AUDIO_HISTORY = history;

const { db, closeDb } = await import("@/lib/db");
const { memoryBlobs, sha256Of, useArchiveForTests } = await import("@/lib/blobs/store");
const encodeModule = await import("./encode");
const { PROFILE, encodeArchivedForPack, encodeForPack, encodeMissingForPack, encodeOgg, oggDurationSec } = encodeModule;
const { LEVEL, LEVEL_LUFS, SOFT, inputFormat, parseLoudness } = await import("../../../../../scripts/lib/encodings.mjs");
const { commitTake } = await import("./commit");
const { cutMissingForPack } = await import("./pieces");
const { restoreTake } = await import("./restore");
const { asSystem, dropLang, dropTeam, newTeamIn, plainTeam, uniqueLang } = await import("@/lib/teams/testing");
const { recordedDirOf } = await import("./adapters");
const { asTeam } = await import("@/lib/teams/acting");

const english = async (): Promise<string> =>
  (await asSystem.query(`select team_of_lang('enUS') as "team"`)).rows[0].team;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "encode-test-"));

function clip(name: string, data: Buffer): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, data);
  return file;
}

function sine(name: string, amplitude: number): string {
  const out = path.join(dir, `${name}.mp3`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", `aevalsrc=${amplitude}*sin(2*PI*1000*t):d=2:s=44100`, "-b:a", "128k", out]);
  return out;
}

/** A take hotter than the soft profile lets through: 1 dB under full scale. */
const loud = () => sine("loud", 0.89);
/** A take the level profile lifts by about 10 dB. */
const quiet = () => sine("quiet", 0.06);

/** An Ogg's integrated loudness and its peak, in LUFS and dBFS. */
function levels(ogg: Buffer): { loudness: number; peak: number } {
  const file = clip(`levels-${Math.random().toString(16).slice(2)}.ogg`, ogg);
  const out = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-i", file, "-af", "ebur128,astats=measure_perchannel=0:measure_overall=Peak_level", "-f", "null", "-"], {
    encoding: "utf8",
  }).stderr;
  return { loudness: parseLoudness(out)!, peak: Number(/Peak level dB: (-?[\d.]+)/.exec(out)![1]) };
}

function tone(): string {
  const out = path.join(dir, "tone.mp3");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-b:a", "128k", out]);
  return out;
}

afterAll(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(history, { recursive: true, force: true });
  await closeDb();
});

describe("inputFormat", () => {
  it("reads an Ogg by its first bytes, whatever the file is called", async () => {
    expect(await inputFormat(clip("master-ogg", Buffer.from("OggS\0\x02rest")))).toBe("ogg");
  });

  it("takes anything else for the mp3 every older master is", async () => {
    expect(await inputFormat(clip("master-id3", Buffer.from("ID3\x04rest")))).toBe("mp3");
    expect(await inputFormat(clip("master-frame", Buffer.from([0xff, 0xfb, 0x90, 0x64])))).toBe("mp3");
  });
});

describe.skipIf(!tools)("encodeOgg", () => {
  it("encodes an Ogg master with no extension", async () => {
    const ogg = path.join(dir, "tone-ogg");
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", tone(), "-c:a", "libvorbis", "-f", "ogg", ogg]);
    const out = await encodeOgg(ogg, PROFILE);
    expect(out.subarray(0, 4).toString()).toBe("OggS");
    expect(oggDurationSec(out)).toBeGreaterThan(0.9);
  });
});

describe.skipIf(!tools)("encodeForPack", () => {
  it("encodes a quests take once, puts it in the bucket and records it", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "dual");
    const master = tone();
    const sha = sha256Of(fs.readFileSync(master));
    try {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      const first = await encodeForPack("quests", sha, master, PROFILE);
      expect(first).not.toBeNull();
      const object = bucket.objects.get(`encodings/${first!.encodedSha256}`);
      expect(object?.contentType).toBe("audio/ogg");
      expect(object?.data.subarray(0, 4).toString()).toBe("OggS");
      expect(first!.durationSec).toBe(oggDurationSec(object!.data));
      expect(first!.durationSec).toBeGreaterThan(0.9);
      expect(first!.durationSec).toBeLessThan(1.2);

      bucket.objects.clear();
      expect(await encodeForPack("quests", sha, master, PROFILE)).toEqual(first);
      // Recorded, so the second commit of the same bytes encodes nothing.
      expect(bucket.objects.size).toBe(0);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
    }
  });

  it.each(["places", "readables", "bosses"] as const)("encodes a %s take too, whose pack ships Ogg as well", async (source) => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "dual");
    const master = tone();
    const sha = sha256Of(fs.readFileSync(master));
    try {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      const done = await encodeForPack(source, sha, master, PROFILE);
      expect(done).not.toBeNull();
      expect(bucket.objects.get(`encodings/${done!.encodedSha256}`)?.data.subarray(0, 4).toString()).toBe("OggS");
      const { rows } = await db().query(`select "source" from "take_encoding" where "sha256" = $1`, [sha]);
      expect(rows).toEqual([{ source }]);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
    }
  });

  it("encodes a take put back live from the archive, once", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(tone());
    const sha = sha256Of(master);
    try {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await bucket.put(`takes/${sha}`, master, "audio/mpeg");
      await encodeArchivedForPack("quests", sha, PROFILE);
      const encodings = [...bucket.objects.keys()].filter((key) => key.startsWith("encodings/"));
      expect(encodings).toHaveLength(1);

      await encodeArchivedForPack("quests", sha, PROFILE);
      expect([...bucket.objects.keys()].filter((key) => key.startsWith("encodings/"))).toEqual(encodings);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
    }
  });

  it("encodes several takes at once for a backfill, and reports each one", async () => {
    const restore = useArchiveForTests(memoryBlobs(), "r2");
    const masters = [0.1, 0.2, 0.3].map((amplitude, i) => fs.readFileSync(sine(`jobs-${i}`, amplitude)));
    const shas = masters.map((master) => sha256Of(master));
    const files = masters.map(() => `gossip/${Math.random().toString(16).slice(2)}encode-jobs.mp3`);
    try {
      for (const [i, master] of masters.entries()) await commitTake("quests", files[i], master, { lineId: `g:encode-jobs-${i}` });
      await db().query(`delete from "take_encoding" where "sha256" = any($1)`, [shas]);

      const reported: boolean[] = [];
      const { encoded } = await encodeMissingForPack("quests", "enUS", await english(), 60_000, undefined, 3, (ok) => reported.push(ok));
      expect(encoded).toBeGreaterThanOrEqual(3);
      expect(reported.filter(Boolean).length).toBe(encoded);
      const { rows } = await db().query(`select "sha256" from "take_encoding" where "source" = 'quests' and "sha256" = any($1)`, [shas]);
      expect(rows).toHaveLength(3);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = any($1)`, [shas]);
      await asSystem.query(`delete from "take" where "file" = any($1)`, [files]);
    }
  });

  it("encodes a live take whose encoding failed at commit, before a release", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(tone());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-missing.mp3`;
    const encoded = async () =>
      (await db().query(`select 1 from "take_encoding" where "source" = 'quests' and "sha256" = $1`, [sha])).rowCount;
    try {
      await commitTake("quests", file, master, { lineId: "g:encode-missing" });
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      expect(await encoded()).toBe(0);

      expect((await encodeMissingForPack("quests", "enUS", await english())).encoded).toBeGreaterThanOrEqual(1);
      expect(await encoded()).toBe(1);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
    }
  });

  it("encodes a second team's live take before that team's release", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(tone());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-second.mp3`;
    const english = await plainTeam("enUS");
    const team = await newTeamIn("enUS", false, "encode-second");
    try {
      // Committed as English's team, as somebody in it would: enUS has two teams here.
      await asTeam("enUS", english, () => commitTake("quests", file, master, { lineId: "g:encode-second" }));
      await asSystem.query(`update "take" set "teamId" = $2 where "file" = $1`, [file, team]);
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);

      await encodeMissingForPack("quests", "enUS", team);
      expect((await db().query(`select 1 from "take_encoding" where "source" = 'quests' and "sha256" = $1`, [sha])).rowCount).toBe(1);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "activity" where "subject" = $1`, [file]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
      await dropTeam(team);
    }
  });

  it.each([null, 0])("replaces an encoding whose duration is %s, which a release stops on", async (duration) => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(tone());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-missing.mp3`;
    try {
      await commitTake("quests", file, master, { lineId: "g:encode-missing" });
      await db().query(`update "take_encoding" set "durationSec" = $2 where "sha256" = $1`, [sha, duration]);

      await encodeMissingForPack("quests", "enUS", await english());
      const { rows } = await db().query(`select "durationSec"::float8 as "d" from "take_encoding" where "sha256" = $1`, [sha]);
      expect(rows).toHaveLength(1);
      expect(rows[0].d).toBeGreaterThan(0.9);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
    }
  });

  it("encodes nothing once its time is spent, so the request that starts a release stays short", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(tone());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-missing.mp3`;
    try {
      await commitTake("quests", file, master, { lineId: "g:encode-missing" });
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);

      expect(await encodeMissingForPack("quests", "enUS", await english(), 0)).toEqual({ encoded: 0, fresh: 0 });
      expect((await db().query(`select 1 from "take_encoding" where "sha256" = $1`, [sha])).rowCount).toBe(0);
    } finally {
      restore();
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
    }
  });

  it("puts a failed encode in the language's activity log, where an admin can read why", async () => {
    const restore = useArchiveForTests(memoryBlobs(), "r2");
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-missing.mp3`;
    try {
      await commitTake("quests", file, Buffer.from("not audio"), { lineId: "g:encode-missing" });
      const { rows } = await asSystem.query(
        `select "lang", "source", "lineId", "detail" from "activity" where "kind" = 'take.encode_failed' and "subject" = $1`,
        [file],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ lang: "enUS", source: "quests", lineId: "g:encode-missing", detail: { version: 1 } });
      expect(rows[0].detail.error).toMatch(/ffmpeg exited/);
      expect(rows[0].detail.error).not.toContain(os.tmpdir());

      // A press that fails on it again says nothing new, so the log keeps the one row, and counts
      // it as tried before, which is what ends a backfill.
      expect((await encodeMissingForPack("quests", "enUS", await english())).fresh).toBe(0);
      const { rowCount } = await asSystem.query(
        `select 1 from "activity" where "kind" = 'take.encode_failed' and "subject" = $1`,
        [file],
      );
      expect(rowCount).toBe(1);
    } finally {
      restore();
      await asSystem.query(`delete from "activity" where "subject" = $1`, [file]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
    }
  });

  it("encodes a team that ships the soft profile in it, beside the plain encoding", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(loud());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-soft.mp3`;
    const english = await plainTeam("enUS");
    const team = await newTeamIn("enUS", false, "encode-soft");
    try {
      await asTeam("enUS", english, () => commitTake("quests", file, master, { lineId: "g:encode-soft" }));
      await asSystem.query(`update "take" set "teamId" = $2 where "file" = $1`, [file, team]);
      await asSystem.query(`update "team" set "packProfile" = $2 where "id" = $1`, [team, SOFT]);

      await encodeMissingForPack("quests", "enUS", team);
      const { rows } = await db().query<{ profile: string; encodedSha256: string }>(
        `select "profile", "encodedSha256" from "take_encoding" where "source" = 'quests' and "sha256" = $1 order by "profile"`,
        [sha],
      );
      expect(rows.map((row) => row.profile)).toEqual([PROFILE, SOFT]);
      const [plain, soft] = rows.map((row) => levels(bucket.objects.get(`encodings/${row.encodedSha256}`)!.data));
      expect(plain.peak).toBeGreaterThan(-2);
      expect(soft.peak).toBeLessThan(0);
      expect(soft.loudness).toBeLessThan(-17.5);
      expect(soft.loudness).toBeLessThan(plain.loudness - 2);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "activity" where "subject" = $1`, [file]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
      await dropTeam(team);
    }
  });

  it("leaves a quiet take's loudness alone in the soft profile", async () => {
    const restore = useArchiveForTests(memoryBlobs(), "r2");
    try {
      const quiet = levels(await encodeOgg(tone(), SOFT));
      const plain = levels(await encodeOgg(tone(), PROFILE));
      expect(Math.abs(quiet.loudness - plain.loudness)).toBeLessThan(0.5);
    } finally {
      restore();
    }
  });

  it("encodes a team that ships the level profile with its quiet takes turned up", async () => {
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const master = fs.readFileSync(quiet());
    const sha = sha256Of(master);
    const file = `gossip/${Math.random().toString(16).slice(2)}encode-level.mp3`;
    const english = await plainTeam("enUS");
    const team = await newTeamIn("enUS", false, "encode-level");
    try {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asTeam("enUS", english, () => commitTake("quests", file, master, { lineId: "g:encode-level" }));
      await asSystem.query(`update "take" set "teamId" = $2 where "file" = $1`, [file, team]);
      await asSystem.query(`update "team" set "packProfile" = $2 where "id" = $1`, [team, LEVEL]);

      await encodeMissingForPack("quests", "enUS", team);
      const { rows } = await db().query<{ profile: string; encodedSha256: string }>(
        `select "profile", "encodedSha256" from "take_encoding" where "source" = 'quests' and "sha256" = $1 order by "profile"`,
        [sha],
      );
      expect(rows.map((row) => row.profile)).toEqual([PROFILE, LEVEL]);
      const [plain, level] = rows.map((row) => levels(bucket.objects.get(`encodings/${row.encodedSha256}`)!.data));
      expect(plain.loudness).toBeLessThan(LEVEL_LUFS - 6);
      expect(Math.abs(level.loudness - LEVEL_LUFS)).toBeLessThan(0.5);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "activity" where "subject" = $1`, [file]);
      await asSystem.query(`delete from "take" where "file" = $1`, [file]);
      await dropTeam(team);
    }
  });

  it("encodes a take with its voice's effects at commit, and again when they change", async () => {
    const restore = useArchiveForTests(memoryBlobs(), "r2");
    const master = fs.readFileSync(sine("effects", 0.4));
    const sha = sha256Of(master);
    const lang = await uniqueLang();
    const team = await newTeamIn(lang, true, "encode-effects");
    const keys = async (table: "take_encoding" | "take_pieces") =>
      (await db().query(`select "profile" from "${table}" where "sha256" = $1 order by "id"`, [sha])).rows.map((row) => row.profile);
    const setEffects = (effects: string) =>
      asSystem.query(
        `insert into "voice_effect" ("teamId", "lang", "key", "effects") values ($1, $2, 'scourge', $3)
         on conflict ("teamId", "lang", "key") do update set "effects" = excluded."effects"`,
        [team, lang, effects],
      );
    try {
      await setEffects("reverb=-15:40:1:4500");
      const first = await commitTake("quests", "gossip/effects.mp3", master, { lineId: "g:effects", voice: "scourge-male-dark" }, { lang });
      const wet = `${PROFILE}+reverb=-15:40:1:4500`;
      expect(await keys("take_encoding")).toEqual([wet]);
      expect(await keys("take_pieces")).toEqual([wet]);
      const { rows } = await db().query(`select "durationSec"::float8 as "sec" from "take_encoding" where "sha256" = $1`, [sha]);
      // The 2 s clip and its reverb's tail.
      expect(rows[0].sec).toBeGreaterThan(3);
      expect((await encodeMissingForPack("quests", lang, team)).encoded).toBe(0);

      await setEffects("lowshelf=120:3");
      const next = `${PROFILE}+lowshelf=120:3`;
      expect((await encodeMissingForPack("quests", lang, team)).encoded).toBe(1);
      expect((await cutMissingForPack("quests", lang, team, 60_000)).cut).toBe(1);
      expect(await keys("take_encoding")).toEqual([wet, next]);
      expect(await keys("take_pieces")).toEqual([wet, next]);

      await setEffects("lowshelf=120:6");
      await restoreTake("quests", "gossip/effects.mp3", first.version, lang, null);
      expect(await keys("take_encoding")).toEqual([wet, next, `${PROFILE}+lowshelf=120:6`]);
    } finally {
      restore();
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await db().query(`delete from "take_pieces" where "sha256" = $1`, [sha]);
      await asSystem.query(`delete from "voice_effect" where "teamId" = $1`, [team]);
      await asSystem.query(`delete from "activity" where "lang" = $1`, [lang]);
      await asSystem.query(`delete from "take" where "teamId" = $1`, [team]);
      await dropTeam(team);
      await dropLang(lang);
    }
  });

  it("logs and gives up on a clip it cannot decode", async () => {
    const restore = useArchiveForTests(memoryBlobs(), "r2");
    try {
      const data = Buffer.from("not audio");
      expect(await encodeForPack("quests", sha256Of(data), clip("not-audio.mp3", data), PROFILE)).toBeNull();
    } finally {
      restore();
    }
  });
});

describe("oggDurationSec", () => {
  const page = (flags: number, granule: bigint, serial: number, body: Buffer) => {
    const header = Buffer.alloc(27);
    header.write("OggS", 0, "latin1");
    header[5] = flags;
    header.writeBigInt64LE(granule, 6);
    header.writeUInt32LE(serial, 14);
    return Buffer.concat([header, body]);
  };
  const identification = Buffer.alloc(30);
  identification.writeUInt32LE(44100, 13);

  it("is the last page's granule over the sample rate", () => {
    const ogg = Buffer.concat([page(2, 0n, 7, identification), page(4, 88200n, 7, Buffer.from("audio"))]);
    expect(oggDurationSec(ogg)).toBe(2);
  });

  it("is not fooled by audio that happens to spell a page's capture pattern", () => {
    const ogg = Buffer.concat([page(2, 0n, 7, identification), page(4, 44100n, 7, Buffer.from("OggS and more"))]);
    expect(oggDurationSec(ogg)).toBe(1);
  });

  it("refuses what is not an Ogg", () => {
    expect(() => oggDurationSec(Buffer.from("not audio"))).toThrow("not an Ogg");
  });
});

describe("encodeOgg", () => {
  it("rejects, rather than crashing the server, when neither encoder exists", async () => {
    const master = clip("missing-tools.mp3", Buffer.from("not audio"));
    await expect(encodeOgg(master, PROFILE, { ffmpeg: "/nonexistent/ffmpeg", oggenc: "/nonexistent/oggenc" })).rejects.toThrow(
      /ENOENT/,
    );
  });

  it.skipIf(!has("ffmpeg", "-version"))("rejects when the encoder is missing or quits while ffmpeg writes to it", async () => {
    const master = tone();
    await expect(encodeOgg(master, PROFILE, { ffmpeg: "ffmpeg", oggenc: "/nonexistent/oggenc" })).rejects.toThrow();
    await expect(encodeOgg(master, PROFILE, { ffmpeg: "ffmpeg", oggenc: "false" })).rejects.toThrow();
  });
});

/** A real Ogg's two pages, one second long: enough for the length a release needs. */
function fakeOgg(): Buffer {
  const page = (flags: number, granule: bigint, body: Buffer) => {
    const header = Buffer.alloc(27);
    header.write("OggS", 0, "latin1");
    header[5] = flags;
    header.writeBigInt64LE(granule, 6);
    header.writeUInt32LE(7, 14);
    return Buffer.concat([header, body]);
  };
  const identification = Buffer.alloc(30);
  identification.writeUInt32LE(44100, 13);
  return Buffer.concat([page(2, 0n, identification), page(4, 44100n, Buffer.from("audio"))]);
}

/** ffmpeg and oggenc stand-ins on PATH, so the encoding runs without either installed. */
function fakeEncoders(): () => void {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), "encode-bin-"));
  const ogg = path.join(bin, "out.ogg");
  fs.writeFileSync(ogg, fakeOgg());
  fs.writeFileSync(path.join(bin, "ffmpeg"), "#!/bin/sh\nprintf RIFF\n", { mode: 0o755 });
  fs.writeFileSync(
    path.join(bin, "oggenc"),
    `#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done\ncat >/dev/null\ncp "${ogg}" "$out"\n`,
    { mode: 0o755 },
  );
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  return () => {
    process.env.PATH = before;
    fs.rmSync(bin, { recursive: true, force: true });
  };
}

describe("encoding a voice actor team's recordings", () => {
  const { encodeRecordingForPack } = encodeModule;
  const random = () => Math.random().toString(16).slice(2);

  async function setup() {
    const lang = await uniqueLang();
    const team = await newTeamIn(lang, false, "encode-va", "va");
    const bucket = memoryBlobs();
    const restore = useArchiveForTests(bucket, "r2");
    const unstub = fakeEncoders();
    const cleanup = async () => {
      unstub();
      restore();
      await dropTeam(team);
      await dropLang(lang);
    };
    return { lang, team, bucket, cleanup };
  }

  const insertRecording = (
    team: string,
    lang: string,
    file: string,
    data: Buffer,
    sha256: string | null,
    archiveFile = "v1-rec.ogg",
    source = "quests",
  ) =>
    asSystem.query(
      `insert into "recording" ("teamId", "source", "lang", "file", "lineId", "version", "format", "archiveFile", "bytes", "durationSec", "credit", "sha256")
       values ($1, $7, $2, $3, 'g:encode-va', 1, 'ogg', $4, $5, 1, 'Ada', $6)`,
      [team, lang, file, archiveFile, data.byteLength, sha256, source],
    );
  const encodingOf = async (sha256: string, source = "quests") =>
    (await db().query(`select "profile" from "take_encoding" where "source" = $2 and "sha256" = $1`, [sha256, source])).rows;

  it.each(["quests", "places", "readables", "bosses"] as const)(
    "encodes a live %s recording that has no encoding, before its team's release",
    async (source) => {
      const { lang, team, bucket, cleanup } = await setup();
      const data = Buffer.from(`OggS recorded ${random()}`);
      const sha = sha256Of(data);
      try {
        await bucket.put(`recordings/${sha}`, data, "audio/ogg");
        await insertRecording(team, lang, `gossip/${random()}encode-va.mp3`, data, sha, "v1-rec.ogg", source);

        expect(await encodeMissingForPack(source, lang, team)).toEqual({ encoded: 1, fresh: 1 });
        expect(await encodingOf(sha, source)).toEqual([{ profile: PROFILE }]);
      } finally {
        await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
        await cleanup();
      }
    },
  );

  it("hashes a recording from before hashes, keeps it in the bucket and encodes it under that hash", async () => {
    const { lang, team, bucket, cleanup } = await setup();
    const data = Buffer.from(`OggS old recording ${random()}`);
    const sha = sha256Of(data);
    const file = `gossip/${random()}encode-va-old.mp3`;
    try {
      const volume = recordedDirOf("quests", file, lang);
      fs.mkdirSync(volume, { recursive: true });
      fs.writeFileSync(path.join(volume, "v1-old.ogg"), data);
      await insertRecording(team, lang, file, data, null, "v1-old.ogg");

      expect((await encodeMissingForPack("quests", lang, team)).encoded).toBe(1);
      const { rows } = await asSystem.query(`select "sha256" from "recording" where "teamId" = $1`, [team]);
      expect(rows).toEqual([{ sha256: sha }]);
      expect(bucket.objects.get(`recordings/${sha}`)?.data).toEqual(data);
      expect(await encodingOf(sha)).toEqual([{ profile: PROFILE }]);
    } finally {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await cleanup();
    }
  });

  it("encodes a recording when it is uploaded", async () => {
    const { lang, team, bucket, cleanup } = await setup();
    const data = Buffer.from(`ID3 uploaded ${random()}`);
    const sha = sha256Of(data);
    const file = `gossip/${random()}encode-va-upload.mp3`;
    try {
      await bucket.put(`recordings/${sha}`, data, "audio/mpeg");
      await encodeRecordingForPack({ source: "quests", lang, sha256: sha, format: "mp3", file, version: 1, lineId: "g:encode-va" }, team);
      expect(await encodingOf(sha)).toEqual([{ profile: PROFILE }]);
    } finally {
      await db().query(`delete from "take_encoding" where "sha256" = $1`, [sha]);
      await cleanup();
    }
  });
});
