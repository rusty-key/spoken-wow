/**
 * A take's clip as its pack ships it, encoded at commit so a release need not encode it again.
 *
 * Every section's packs ship it, in the profile the take's team picked. The recipes live in
 * scripts/lib/encodings.mjs, which the builds read too, so a clip encoded here and one encoded by a
 * build are the same file. What a take is encoded and recorded as, `profile` below, is its team's
 * profile with its voice's effects (encodingKeySql). Best effort: a zip's build encodes whatever
 * scripts/audio/fetch-encodings.mjs does not find, and a Manager release stops on it.
 */
import "server-only";

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";

import { recordActivity } from "@/lib/activity/store";
import { archive, blobKey, sha256Of } from "@/lib/blobs/store";
import { putArchived } from "@/lib/blobs/keep";
import { blobBytes } from "@/lib/blobs/where";
import { ALL_TEAMS, query, queryIn, type TeamId } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import type { Source } from "@/lib/sections";
import { asTeam } from "@/lib/teams/acting";
import { teamKindOf } from "@/lib/teams/store";

import { encodingKeySql, filterArgs, inputFormat, isProfile, PLAIN } from "../../../../../scripts/lib/encodings.mjs";
import { clipKeySql } from "../../../../../pipelines/lib/release-team.mjs";
import { recordedDirOf } from "./adapters";
import { withLocalCopy } from "./bytes";

/** The profile a team that picked none ships. */
export const PROFILE = PLAIN;

export async function profileOf(team: TeamId): Promise<string> {
  const [row] = await queryIn<{ packProfile: string | null }>(
    ALL_TEAMS,
    `select "packProfile" from "team" where "id" = $1`,
    [team],
  );
  const profile = row?.packProfile ?? PROFILE;
  // A value the check constraint allows but this code does not know would ship unencoded clips.
  if (!isProfile(profile)) throw new Error(`team ${team} ships ${profile}, which this site cannot encode`);
  return profile;
}

export type Voiced = { voice?: string | null; narratorVoice?: string | null; origin: string };

/** What a take of `team`'s about to be committed is encoded as. */
export async function encodingKeyFor(team: TeamId, lang: Lang, take: Voiced): Promise<string> {
  const [row] = await queryIn<{ key: string }>(
    team,
    `select ${encodingKeySql("$1::text", "t")} as "key"
       from (select $2::uuid as "teamId", $3::text as "lang", $4::text as "voice", $5::text as "narratorVoice", $6::text as "origin") t`,
    [await profileOf(team), team, lang, take.voice ?? null, take.narratorVoice ?? null, take.origin],
  );
  return row.key;
}

export async function encodingKeyOf(team: TeamId, source: Source, file: string, version: number, lang: Lang): Promise<string> {
  const profile = await profileOf(team);
  const [row] = await queryIn<{ key: string }>(
    team,
    `select ${encodingKeySql("$1::text", "t")} as "key" from "take" t
      where t."teamId" = $2 and t."source" = $3 and t."file" = $4 and t."version" = $5 and t."lang" = $6`,
    [profile, team, source, file, version, lang],
  );
  return row?.key ?? profile;
}

/** A stuck encoder would otherwise hold its take's lock, or a release press, forever. */
const ENCODE_TIMEOUT_MS = 60_000;

function finished(child: ChildProcess, command: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let stderr = "";
    child.stderr?.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited ${code ?? signal}: ${stderr.slice(0, 300)}`)),
    );
  });
}

export type Encoders = { ffmpeg: string; oggenc: string };

export const ENCODERS: Encoders = { ffmpeg: "ffmpeg", oggenc: "oggenc" };

/**
 * ffmpeg decodes into oggenc. The pipeline listens on both ends of the pipe: an encoder that is
 * missing or exits early leaves the decoder writing into a closed pipe, and an unheard EPIPE is
 * an uncaught exception that takes the server down. Either failing kills both.
 */
export async function encodeOgg(master: string, profile: string = PROFILE, tools: Encoders = ENCODERS): Promise<Buffer> {
  const input = ["-f", await inputFormat(master), "-i", master];
  return encodeOggFrom([...input, ...(await filterArgs(profile, input, tools.ffmpeg))], tools);
}

/** PLAIN's recipe for what ffmpeg reads with `input`, its arguments up to the output's. */
export async function encodeOggFrom(input: string[], tools: Encoders = ENCODERS): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spoken-encode-"));
  const out = path.join(dir, "clip.ogg");
  const decoder = spawn(
    tools.ffmpeg,
    ["-nostdin", "-loglevel", "error", ...input, "-ac", "1", "-f", "wav", "-"],
    { stdio: ["ignore", "pipe", "pipe"], timeout: ENCODE_TIMEOUT_MS },
  );
  const encoder = spawn(tools.oggenc, ["-Q", "-q", "0", "-o", out, "-"], {
    stdio: ["pipe", "ignore", "pipe"],
    timeout: ENCODE_TIMEOUT_MS,
  });
  try {
    await Promise.all([
      pipeline(decoder.stdout!, encoder.stdin!),
      finished(decoder, tools.ffmpeg),
      finished(encoder, tools.oggenc),
    ]);
    return await fs.readFile(out);
  } catch (error) {
    decoder.kill();
    encoder.kill();
    throw error;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * The length the pack's table lists, as mutagen reads it: the last page's granule position over the
 * sample rate. `bytes` needs only the start and the end of the file (a page is under 64 KB).
 */
export function oggDurationSec(bytes: Buffer): number {
  if (bytes.subarray(0, 4).toString("latin1") !== "OggS") throw new Error("not an Ogg");
  const serial = bytes.readUInt32LE(14);
  const sampleRate = bytes.readUInt32LE(40);
  for (let at = bytes.lastIndexOf("OggS"); at > 0; at = bytes.lastIndexOf("OggS", at - 1)) {
    // Audio can hold these four bytes by chance; a real last page has this serial and its flag.
    if (at + 18 <= bytes.length && bytes[at + 4] === 0 && bytes[at + 5] & 4 && bytes.readUInt32LE(at + 14) === serial) {
      return Number(bytes.readBigInt64LE(at + 6)) / sampleRate;
    }
  }
  throw new Error("an Ogg with no last page");
}

export type Encoding = { encodedSha256: string; bytes: number; durationSec: number };

/**
 * A row with no length counts as none, and so does a zero length: scripts/audio/sounds.mjs stops
 * a release on either.
 */
async function recorded(source: Source, sha256: string, profile: string): Promise<Encoding | undefined> {
  const [done] = await query<Encoding>(
    `select "encodedSha256", "bytes", "durationSec"::float8 as "durationSec" from "take_encoding"
      where "source" = $1 and "sha256" = $2 and "profile" = $3 and "durationSec" > 0`,
    [source, sha256, profile],
  );
  return done;
}

/** The live take an encoding is for, so a failure can be put where its team will see it. */
export type EncodedTake = { lang: Lang; file: string; version: number; lineId?: string | null };

const FAILED = "take.encode_failed";

/**
 * Logged on the droplet and recorded in the language's activity log: the log is where an admin
 * whose release stopped can read why, and few of them can read the droplet's. The same failure
 * of the same take within a day is one row, so pressing release again does not fill the log.
 */
async function failed(source: Source, sha256: string, take: EncodedTake | undefined, error: unknown): Promise<void> {
  console.warn(`encoding ${source} take ${sha256.slice(0, 12)} for its pack failed:`, error);
  if (!take) return;
  // ffmpeg names its input, a fresh temporary file each time, and its decoder's address, which
  // would make every repeat of one failure look new.
  const message = (error instanceof Error ? error.message : String(error))
    .split(os.tmpdir())
    .map((part, i) => (i === 0 ? part : part.replace(/^[^\s:]*/, "<clip>")))
    .join("")
    .replace(/ @ 0x[0-9a-f]+/g, "")
    .slice(0, 500);
  try {
    const [seen] = await queryIn(
      ALL_TEAMS,
      `select 1 from "activity"
        where "lang" = $1 and "at" > now() - interval '1 day' and "kind" = $2
          and "subject" = $3 and "detail"->>'version' = $4 and "detail"->>'error' = $5
        limit 1`,
      [take.lang, FAILED, take.file, String(take.version), message],
    );
    if (seen) return;
  } catch {
    // Better a repeated row than none.
  }
  await recordActivity({
    kind: FAILED,
    lang: take.lang,
    actorId: null,
    source,
    subject: take.file,
    lineId: take.lineId ?? null,
    detail: { version: take.version, error: message },
  });
}

/**
 * Encodes and records, with no look first. Returns the encoding the table holds, which is another
 * caller's when one encoding the same bytes recorded first: oggenc's output differs every run.
 */
async function encodeAndRecord(
  source: Source,
  sha256: string,
  master: string,
  profile: string,
  lang: Lang | undefined,
): Promise<Encoding> {
  return recordEncoding(source, sha256, profile, await encodeOgg(master, profile), lang);
}

/**
 * Keep `encoded` as `sha256`'s encoding in `profile` and record it. An imported clip already in
 * the profile is its own encoding, so it ships byte for byte as players had it.
 */
export async function recordEncoding(
  source: Source,
  sha256: string,
  profile: string,
  encoded: Buffer,
  lang: Lang | undefined,
): Promise<Encoding> {
  const durationSec = oggDurationSec(encoded);
  if (!(durationSec > 0)) throw new Error("the Ogg has no length: the take may hold no audio");
  const encodedSha256 = sha256Of(encoded);
  // Beside its take, in the team's bucket when the team keeps one; ours without a language.
  if (lang) await putArchived("encodings", encodedSha256, encoded, "audio/ogg", lang);
  else await archive().put(blobKey("encodings", encodedSha256), encoded, "audio/ogg");
  // A row with no length never shipped from the Manager, whose release stops on it, so replacing
  // its Ogg makes no player download anything again.
  const [kept] = await query<Encoding>(
    `insert into "take_encoding" ("source", "sha256", "profile", "encodedSha256", "bytes", "durationSec")
     values ($1, $2, $3, $4, $5, $6)
     on conflict ("source", "sha256", "profile") do update
        set "encodedSha256" = excluded."encodedSha256", "bytes" = excluded."bytes", "durationSec" = excluded."durationSec"
      where coalesce("take_encoding"."durationSec", 0) <= 0
     returning "encodedSha256", "bytes", "durationSec"::float8 as "durationSec"`,
    [source, sha256, profile, encodedSha256, encoded.byteLength, durationSec],
  );
  const done = kept ?? (await recorded(source, sha256, profile));
  if (!done) throw new Error("its encoding was neither recorded nor found");
  return done;
}

/** Long enough for a passing blip in the bucket, the database or the one CPU to clear. */
const RETRY_AFTER_MS = 2_000;

/**
 * Never throws: what went wrong is logged, and a release lists the live takes without one. The
 * duration recorded is the Ogg's, because a release reads no clips to measure. Tried twice,
 * because a failure here is otherwise only found when a release stops on it.
 */
export async function encodeForPack(
  source: Source,
  sha256: string,
  master: string,
  profile: string,
  take?: EncodedTake,
): Promise<Encoding | null> {
  try {
    const done = await recorded(source, sha256, profile);
    if (done) return done;
  } catch (error) {
    await failed(source, sha256, take, error);
    return null;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await encodeAndRecord(source, sha256, master, profile, take?.lang);
    } catch (error) {
      if (attempt >= 2) {
        await failed(source, sha256, take, error);
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    }
  }
}

/** Where a clip's master is kept: a take's, or a voice actor's upload in the format it came as. */
type Master = { prefix: "takes" | "recordings"; ext: string };

const TAKE: Master = { prefix: "takes", ext: "mp3" };

const recordingMaster = (format: string | null): Master => ({ prefix: "recordings", ext: format === "ogg" ? "ogg" : "mp3" });

/** The master from the archive, encoded. Never throws; false when it could not be. */
async function encodeFromArchive(
  source: Source,
  sha256: string,
  profile: string,
  take?: EncodedTake,
  kept: Master = TAKE,
): Promise<boolean> {
  const redo = kept.prefix === "takes" ? "regenerate the line" : "upload the recording again";
  try {
    const master = await blobBytes(blobKey(kept.prefix, sha256), take?.lang);
    if (!master) throw new Error(`its audio is not in the archive's bucket: ${redo}`);
    // A team's bucket answers for what it holds: the encoding is kept under the master's hash.
    if (sha256Of(master) !== sha256) throw new Error(`the archive's copy does not match its hash: ${redo}`);
    // An uploaded Ogg is encoded too: an actor's export is in no pack profile, and the team's
    // packs must all sound alike.
    return (await withLocalCopy(master, kept.ext, (file) => encodeForPack(source, sha256, file, profile, take))) !== null;
  } catch (error) {
    await failed(source, sha256, take, error);
    return false;
  }
}

/**
 * The hash of a recording uploaded before recordings had one, which its encoding is keyed by.
 * The bytes go in the bucket before the row names them, since a row with a hash is read from there.
 */
async function hashRecording(
  source: Source,
  lang: Lang,
  team: TeamId,
  clip: { file: string; version: number; archiveFile: string; format: string | null },
): Promise<string> {
  const data = await fs.readFile(path.join(recordedDirOf(source, clip.file, lang), clip.archiveFile));
  const sha256 = sha256Of(data);
  await putArchived("recordings", sha256, data, clip.format === "ogg" ? "audio/ogg" : "audio/mpeg", lang);
  await queryIn(
    team,
    `update "recording" set "sha256" = $5
      where "source" = $1 and "lang" = $2 and "file" = $3 and "version" = $4 and "sha256" is null`,
    [source, lang, clip.file, clip.version, sha256],
  );
  return sha256;
}

/**
 * Every live clip of `team`'s in a language with no usable encoding, encoded before that team's
 * release, which stops on any such clip: its takes, or a voice actor team's live recordings. Encoding
 * at commit is best effort, and only a release would otherwise find a failure. The releasing team's:
 * each team's pack sends its own clips.
 *
 * This runs inside the request that starts the release, and nginx gives that request 60 seconds
 * before the page reports a failure for a release that is in fact starting. So it waits at most
 * `budgetMs` in all, even for one slow encode, which carries on alone and records itself when it
 * finishes. Newest first, since those are the takes the release is about to send, and a take that
 * failed in the past day last, so a take that will never encode does not spend every press's time.
 * Takes at most 500, and says how many it encoded and how many it tried that had not failed in the
 * past day: a caller that goes on while those are left reaches every take once.
 *
 * In the team's profile, or in `profile`, with each voice's effects: encoding a team's takes in a profile before it switches to
 * it, so its next release does not stop on a whole pack of takes without one. A backfill passes
 * `jobs` above 1, since each take mostly waits on the bucket, the database and the encoder.
 */
export async function encodeMissingForPack(
  source: Source,
  lang: Lang,
  team: TeamId,
  budgetMs = 30_000,
  profile?: string,
  jobs = 1,
  onTake?: (encoded: boolean) => void,
): Promise<{ encoded: number; fresh: number }> {
  const until = Date.now() + budgetMs;
  profile ??= await profileOf(team);
  const missing = await queryIn<{
    sha256: string | null;
    file: string;
    version: number;
    lineId: string | null;
    recorded: boolean;
    format: string | null;
    archiveFile: string;
    key: string;
    failedBefore: boolean;
  }>(
    ALL_TEAMS,
    `select "sha256", "file", "version", "lineId", "recorded", "format", "archiveFile", "key", "failedBefore" from (
       select distinct on (coalesce(c."sha256", c."file"), enc."key") enc."key", c."sha256", c."file", c."version", c."lineId",
              c."recorded", c."format", c."archiveFile", c."createdAt"
         from live_clip($1, $2, $5) c
         ${clipKeySql({ clip: "c", source: "$1", lang: "$2", team: "$5", profile: "$3::text" })}
         left join "take_encoding" e
           on e."source" = $1 and e."sha256" = c."sha256" and e."profile" = enc."key"
        where (c."sha256" is not null or c."recorded")
          and coalesce(e."durationSec", 0) <= 0
        order by coalesce(c."sha256", c."file"), enc."key", c."createdAt" desc
     ) live
     cross join lateral (select exists (select 1 from "activity" a
                       where a."lang" = $2 and a."at" > now() - interval '1 day' and a."kind" = $4
                         and a."subject" = live."file" and a."detail"->>'version' = live."version"::text) as "failedBefore") f
     order by "failedBefore", "createdAt" desc
     limit 500`,
    [source, lang, profile, FAILED, team],
  );
  const counts = { encoded: 0, fresh: 0 };
  const queue = [...missing];
  // Out of takes, or out of time: every worker stops.
  let stopped = false;
  const encodeNext = async () => {
    const next = queue.shift();
    if (!next) return false;
    const { sha256, failedBefore, recorded, format, archiveFile, key, ...take } = next;
    const left = until - Date.now();
    if (left <= 0) return false;
    let timer: NodeJS.Timeout | undefined;
    const outOfTime = new Promise<"late">((resolve) => (timer = setTimeout(() => resolve("late"), left)));
    // As the team: where the language has several, nobody else finds where its take is kept.
    const encoded = asTeam(lang, team, async () => {
      const clip = { lang, ...take };
      if (!recorded) return encodeFromArchive(source, sha256!, key, clip);
      let hash = sha256;
      if (!hash) {
        try {
          hash = await hashRecording(source, lang, team, { ...take, archiveFile, format });
        } catch (error) {
          await failed(source, take.file, clip, error);
          return false;
        }
      }
      return encodeFromArchive(source, hash, key, clip, recordingMaster(format));
    });
    const result = await Promise.race([encoded, outOfTime]);
    clearTimeout(timer);
    if (result === "late") return false;
    if (result) counts.encoded++;
    if (!failedBefore) counts.fresh++;
    onTake?.(result);
    return true;
  };
  const worker = async () => {
    while (!stopped) if (!(await encodeNext())) stopped = true;
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker));
  return counts;
}

/** For a take put back live, which may be older than encoding at commit. Never throws. */
export async function encodeArchivedForPack(source: Source, sha256: string, profile: string, take?: EncodedTake): Promise<void> {
  try {
    if (await recorded(source, sha256, profile)) return;
  } catch (error) {
    await failed(source, sha256, take, error);
    return;
  }
  await encodeFromArchive(source, sha256, profile, take);
}

/**
 * An upload, encoded as a take is at commit, so its team's release finds the encoding. Never
 * throws. Only a voice actor team's packs ship recordings, so no other team's is encoded. One
 * outside the bucket has no hash and waits for the release to hash it.
 */
export async function encodeRecordingForPack(
  recording: { source: Source; lang: Lang; sha256: string | null; format: string; file: string; version: number; lineId: string | null },
  team: TeamId,
): Promise<void> {
  const { source, lang, sha256, format, ...take } = recording;
  if (!sha256) return;
  const clip = { lang, ...take };
  await asTeam(lang, team, async () => {
    let profile;
    try {
      if ((await teamKindOf(team)) !== "va") return;
      profile = await profileOf(team);
      if (await recorded(source, sha256, profile)) return;
    } catch (error) {
      await failed(source, sha256, clip, error);
      return;
    }
    await encodeFromArchive(source, sha256, profile, clip, recordingMaster(format));
  });
}
