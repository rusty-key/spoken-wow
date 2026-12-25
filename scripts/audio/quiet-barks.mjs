#!/usr/bin/env node
// Writes each bark of a quests store twice more, quieter, into barks-mid/ and barks-far/.
//
//   node scripts/audio/quiet-barks.mjs <store> [oggenc flags]     (SPOKEN_ARCHIVE_URL for a store of pointers)
//
// An addon's sound has no position, so a bark is as loud from across the street as up close. The
// addon picks a copy by how far the NPC stands. The game's own clips fade from full at 8 yards to
// nothing at 45 (its SoundKit table), and these are about where that falls at the distances an
// addon can tell apart.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readPointer } from "../lib/clip-pointer.mjs";
import { archiveBase, downloadVerified, eachParallel } from "../lib/download.mjs";

const LEVELS = { mid: 0.4, far: 0.2 };

const finished = (child, what) =>
  new Promise((done, fail) => {
    child.on("error", fail);
    child.on("close", (code) => (code === 0 ? done() : fail(new Error(`${what} exited ${code}`))));
  });

async function quieten(from, to, gain, oggFlags) {
  const decode = ["-nostdin", "-loglevel", "error", "-i", from, "-af", `volume=${gain}`, "-ac", "1", "-map_metadata", "-1", "-bitexact"];
  if (extname(to) !== ".ogg") {
    await finished(spawn("ffmpeg", [...decode, "-codec:a", "libmp3lame", "-q:a", "6", "-y", to], { stdio: ["ignore", "ignore", "inherit"] }), `ffmpeg on ${from}`);
    return;
  }
  const ffmpeg = spawn("ffmpeg", [...decode, "-f", "wav", "-"], { stdio: ["ignore", "pipe", "inherit"] });
  // oggenc numbers each stream at random, and a player would download every copy again each release.
  const oggenc = spawn("oggenc", ["-Q", "--serial", "1", ...oggFlags, "-o", to, "-"], { stdio: ["pipe", "ignore", "inherit"] });
  ffmpeg.stdout.pipe(oggenc.stdin);
  await Promise.all([finished(ffmpeg, `ffmpeg on ${from}`), finished(oggenc, `oggenc for ${to}`)]);
}

/** How many barks `store` holds, each now with its quieter copies. */
export async function quietBarks(store, { archiveUrl = null, oggFlags = ["-q", "0"], log = console.log } = {}) {
  const levels = Object.entries(LEVELS).map(([name, gain]) => ({ folder: `barks-${name}`, gain }));
  for (const { folder } of levels) await rm(join(store, folder), { recursive: true, force: true });
  const barks = existsSync(join(store, "barks"))
    ? (await readdir(join(store, "barks"))).filter((name) => /\.(ogg|mp3)$/.test(name))
    : [];
  if (!barks.length) return 0;
  for (const { folder } of levels) await mkdir(join(store, folder));

  const clips = await mkdtemp(join(tmpdir(), "spoken-barks-"));
  try {
    let done = 0;
    await eachParallel(barks, async (name) => {
      let from = join(store, "barks", name);
      const pointer = await readPointer(from);
      if (pointer) {
        if (!archiveUrl) throw new Error("the barks are pointers: set SPOKEN_ARCHIVE_URL");
        from = join(clips, name);
        await downloadVerified(`${archiveBase(archiveUrl)}${pointer.key}`, pointer.sha256, from);
      }
      for (const { folder, gain } of levels) await quieten(from, join(store, folder, name), gain, oggFlags);
      if (++done % 100 === 0 || done === barks.length) log(`  ${done}/${barks.length} barks quietened`);
    }, availableParallelism());
  } finally {
    await rm(clips, { recursive: true, force: true });
  }

  const table = join(store, "durations.json");
  if (existsSync(table)) {
    const durations = JSON.parse(await readFile(table, "utf8"));
    for (const name of barks) {
      const stem = basename(name, extname(name));
      for (const { folder } of levels) durations[`${folder}/${stem}`] = durations[`barks/${stem}`];
    }
    await writeFile(table, `${JSON.stringify(durations)}\n`);
  }
  return barks.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [store, ...oggFlags] = process.argv.slice(2);
  if (!store) {
    console.error("usage: quiet-barks.mjs <store> [oggenc flags]");
    process.exit(2);
  }
  await quietBarks(store, { archiveUrl: process.env.SPOKEN_ARCHIVE_URL, ...(oggFlags.length ? { oggFlags } : {}) });
}
