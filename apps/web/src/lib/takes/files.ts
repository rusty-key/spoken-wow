/**
 * Whether a section can address a file at all.
 *
 * The guard on every take route, and a whitelist rather than a shape check: a path either
 * names a file some line owns or it does not exist, and no amount of "../" produces a
 * member of that set. Each section already builds this set for its own audio route; this
 * is the same question asked in one place, so a new route cannot accidentally ask it a
 * weaker way.
 */
import "server-only";

import { fileIndex } from "@/lib/audio";
import { isBarkFile } from "@/lib/barks/catalogue";
import { addressableFiles as readablesFiles } from "@/lib/readables/audio";

import { addressableFiles as placesFiles } from "@/lib/places/audio";
import { addressableFiles as bossesFiles } from "@/lib/bosses/audio";
import { BASE_LANG, type Lang } from "@/lib/lang";
import type { Source } from "@/lib/sections";
import { gameOf } from "@/lib/teams/store";

/**
 * Places, readables and bosses name a file without its extension; their addressable sets carry one. A
 * quests file is English's, or one only the language has. English first: nearly every file is
 * one, and its catalogue is the cheaper of the two to keep current.
 */
export async function isAddressableFile(source: Source, file: string, lang: Lang = BASE_LANG): Promise<boolean> {
  if (source === "quests" && file.startsWith("barks/")) {
    return isBarkFile(lang, file);
  }
  // No clip of a story can be made yet, so no path names one.
  if (source === "stories") return false;
  const game = await gameOf(lang);
  if (source === "quests") {
    return (await fileIndex(BASE_LANG, game)).has(file) || (lang !== BASE_LANG && (await fileIndex(lang)).has(file));
  }
  const files =
    source === "places" ? await placesFiles(game) : source === "bosses" ? await bossesFiles(game) : await readablesFiles(game);
  return files.has(`${file}.mp3`);
}
