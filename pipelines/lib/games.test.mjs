import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_GAME, GAMES, isGame, tableOf } from "./games.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** `{ classic: "public" }` or its Python twin, as [game, schema] pairs. */
const pairs = (literal) => [...literal.matchAll(/"?(\w+)"?: "(\w+)"/g)].map(([, game, schema]) => [game, schema]);

test("a game's table is named with its schema", () => {
  assert.equal(tableOf("classic", "quest_line"), '"public"."quest_line"');
  assert.equal(tableOf("retail", "quest_line"), '"retail"."quest_line"');
});

test("no game is an error, never Classic", () => {
  for (const game of [undefined, null, "", "tbc", "toString"]) {
    assert.equal(isGame(game), false);
    assert.throws(() => tableOf(game, "quest_line"), /is not a game/);
  }
});

test("the site, these tools and the quests build have the same games in the same schemas", () => {
  const here = GAMES.map((game) => [game, tableOf(game, "x").split('"')[1]]);
  const site = read("../../apps/web/src/lib/tables.ts");
  assert.deepEqual(pairs(/const SCHEMAS[^=]*= (\{.*?\})/s.exec(site)[1]), here);
  assert.match(read("../../apps/web/src/lib/game.ts"), new RegExp(`DEFAULT_GAME: Game = "${DEFAULT_GAME}"`));
  const python = read("../quests/tts_cli/games.py");
  assert.deepEqual(pairs(/^SCHEMAS = (\{.*?\})/ms.exec(python)[1]), here);
  assert.match(python, new RegExp(`^DEFAULT_GAME = "${DEFAULT_GAME}"$`, "m"));
});
