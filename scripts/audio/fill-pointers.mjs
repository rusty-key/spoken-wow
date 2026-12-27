#!/usr/bin/env node
// Turn a pack built from clip pointers into one the game can play, to hear it before it is released.
//
//   SPOKEN_ARCHIVE_URL=https://… node scripts/audio/fill-pointers.mjs <pack folder>
//
// Each pointer (scripts/lib/clip-pointer.mjs) is replaced by the clip it names. A folder filled part
// of the way is finished by running it again. Never publish the result: a release copies the clips
// itself, and players would download every one of them.
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { readPointer } from "../lib/clip-pointer.mjs";
import { archiveBase, downloadVerified, eachParallel } from "../lib/download.mjs";

/** Returns how many clips were filled in. Throws when one could not be. */
export async function fillPointers(folder, base, onClip = () => {}, fetchImpl = fetch) {
  const files = (await readdir(folder, { recursive: true })).filter((file) => file.endsWith(".ogg")).map((file) => join(folder, file));
  let filled = 0;
  let seen = 0;
  await eachParallel(files, async (file) => {
    const pointer = await readPointer(file);
    if (pointer) {
      await downloadVerified(`${base}${pointer.key}`, pointer.sha256, file, fetchImpl);
      filled++;
    }
    onClip(++seen, files.length);
  });
  return filled;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const folder = process.argv[2];
  if (!folder || !process.env.SPOKEN_ARCHIVE_URL) {
    console.error("usage: SPOKEN_ARCHIVE_URL=https://… fill-pointers.mjs <pack folder>");
    process.exit(2);
  }
  const started = Date.now();
  const filled = await fillPointers(folder, archiveBase(process.env.SPOKEN_ARCHIVE_URL), (done, total) => {
    if (done % 500 !== 0 && done !== total) return;
    const left = Math.round((((Date.now() - started) / done) * (total - done)) / 1000);
    console.log(`  ${done}/${total} clips, ${left} s left`);
  });
  console.log(`${filled} clips filled in`);
}
