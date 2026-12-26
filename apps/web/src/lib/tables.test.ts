import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { gameOfClient } from "@/lib/game";

import { GAME_TABLES, tableOf } from "./tables";

const SRC = path.resolve(__dirname, "..");

// `${join} "npc"` names a table as well: the keyword is in the interpolated part.
const NAMED = new RegExp(`(?:\\b(?:from|join|into|update)|\\$\\{[^}]*\\})\\s+"(?:${GAME_TABLES.join("|")})"`, "i");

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

  it("are named with a game in every file", () => {
    const found = sources(SRC)
      .filter((file) => NAMED.test(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC, file).split(path.sep).join("/"))
      .sort();
    // One named without its schema reads Classic, whatever the game.
    expect(found).toEqual([]);
  });
});
