// Every book's place, the ones Places.lua leaves out included: a book with no English page is
// not in Books.lua, so its place ships in the voice pack of its language, which is built from the
// database alone and cannot place it itself.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { compareIds, luaTableId } from "./lua.mjs";

export const PLACEMENTS = fileURLToPath(new URL("../../placements.json", import.meta.url));

/** `places` (book id -> place) as the file holds them: one book a line, by id, so a diff shows only
 * what moved. */
export function placementsJson(places) {
  const lines = [...places.keys()].sort(compareIds).map((id) => `    ${JSON.stringify(String(id))}: ${JSON.stringify(places.get(id))}`);
  return `{\n  "generated": "by pipelines/readables/tools/places.mjs; regenerate with: make readables-places",\n  "books": {\n${lines.join(",\n")}\n  }\n}\n`;
}

/** The file's places, keyed as Lua keys a book id. A missing file is an error, rather than every
 * pack book filed under no origin. */
export async function readPlacements(path = PLACEMENTS) {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error(`no ${path}: its books would have no place -- run make readables-places`);
  }
  return new Map(Object.entries(JSON.parse(text).books).map(([id, place]) => [luaTableId(id), place]));
}
