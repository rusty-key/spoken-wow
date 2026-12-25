import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { gameOfClient } from "@/lib/game";

import { GAME_TABLES, tableOf } from "./tables";

const SRC = path.resolve(__dirname, "..");

/**
 * Files that still name a game's table directly, so read Classic whatever the game. A file leaves
 * once its queries take a game; none may join.
 */
const UNSCOPED = [
  "app/api/quests/lines/ignore/route.ts",
  "lib/bosses/catalogue.ts",
  "lib/bosses/story.ts",
  "lib/broadcast/relink.ts",
  "lib/broadcast/store.ts",
  "lib/contributions/accept.ts",
  "lib/contributions/book-match.ts",
  "lib/contributions/class-words.ts",
  "lib/contributions/correction.ts",
  "lib/contributions/english.ts",
  "lib/contributions/gossip.ts",
  "lib/contributions/known.ts",
  "lib/contributions/missing-audio.ts",
  "lib/contributions/readers.ts",
  "lib/contributions/store.ts",
  "lib/lines/delete.ts",
  "lib/names/observed.ts",
  "lib/names/speakers.ts",
  "lib/names/store.ts",
  "lib/npc/store.ts",
  "lib/npc/suggestions.ts",
  "lib/places/catalogue.ts",
  "lib/places/lore.ts",
  "lib/quests/levels.ts",
  "lib/quests/moment-rewrite.ts",
  "lib/quests/sightings.ts",
  "lib/quests/speakers.ts",
  "lib/quests/text.ts",
  "lib/readables/catalogue.ts",
  "lib/readables/text.ts",
  "lib/releases/pending.ts",
  "lib/reports/contribute.ts",
  "lib/stamp.ts",
  "lib/takes/pieces.ts",
  "lib/text-api/batches.ts",
  "lib/text-api/bosses.ts",
  "lib/text-api/catalogue-page.ts",
  "lib/text-api/places.ts",
  "lib/text-api/quests.ts",
  "lib/text-api/readables.ts",
  "lib/text-api/testing.ts",
  "lib/voices/types-store.ts",
];

const NAMED = new RegExp(`\\b(?:from|join|into|update)\\s+"(?:${GAME_TABLES.join("|")})"`, "i");

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(at);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [at] : [];
  });
}

describe("game tables", () => {
  it("names each game's own", () => {
    expect(tableOf("classic", "quest_line")).toBe(`"public"."quest_line"`);
    expect(tableOf("retail", "quest_line")).toBe(`"retail"."quest_line"`);
  });

  it("puts every client but Retail in Classic", () => {
    expect(gameOfClient("retail")).toBe("retail");
    for (const family of ["era", "forever", "anniversary", "legacy", "other", null] as const) {
      expect(gameOfClient(family)).toBe("classic");
    }
  });

  it("are named with a game in every file but the ones still to convert", () => {
    const found = sources(SRC)
      .filter((file) => NAMED.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC, file).split(path.sep).join("/"))
      .sort();
    expect(found).toEqual(UNSCOPED);
  });
});
