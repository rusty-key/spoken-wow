// Writes into a built pack's .toc how many audio files it holds, and the path of the first. An addon
// cannot list a folder: this is how addons/Spoken/SlowReload.lua knows which packs are large and, by
// playing that one file, whether the pack's audio is in AddOns at all.
// pipelines/quests/tts_cli/build.py must write the same two keys.
//
//   node scripts/lib/pack-files.mjs <the pack's folder>
import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { listFiles } from "../manager/manifest.mjs";

/** `toc` with the count of the audio among `files`, "/" paths in the pack. */
export function withPackFiles(toc, files) {
  const audio = files.filter((path) => /\.(ogg|mp3)$/i.test(path)).sort();
  const lines = toc.split("\n").filter((line) => !/^## X-Spoken-(Files|FirstFile):/.test(line));
  if (audio.length === 0) return lines.join("\n");
  // After the last "## " line: the client reads no key below the list of files.
  const at = lines.findLastIndex((line) => line.startsWith("## ")) + 1;
  lines.splice(at, 0, `## X-Spoken-Files: ${audio.length}`, `## X-Spoken-FirstFile: ${audio[0].replaceAll("/", "\\")}`);
  return lines.join("\n");
}

export async function stampPackFiles(folder) {
  const toc = join(folder, `${basename(folder)}.toc`);
  await writeFile(toc, withPackFiles(await readFile(toc, "utf8"), await listFiles(folder)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (!process.argv[2]) {
    console.error("usage: pack-files.mjs <the pack's folder>");
    process.exit(1);
  }
  await stampPackFiles(resolve(process.argv[2]));
}
