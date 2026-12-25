// The games Spoken voices, each with text of its own (docs/platform/GAMES.md): the pipelines' half
// of the site's lib/game.ts and lib/tables.ts. tts_cli/games.py is the quests build's.
// games.test.mjs fails when any of them disagree.

/** The game of a build that names no team. */
export const DEFAULT_GAME = "classic";

const SCHEMAS = { classic: "public", retail: "retail" };

export const GAMES = Object.keys(SCHEMAS);

export function isGame(value) {
  return Object.hasOwn(SCHEMAS, value ?? "");
}

/**
 * `table` of `game`, quoted for SQL. The game is always an argument: a query that left it to the
 * connection's search_path would silently read Classic for a Retail team.
 */
export function tableOf(game, table) {
  if (!isGame(game)) throw new Error(`${game} is not a game (expected one of ${GAMES.join(", ")})`);
  return `"${SCHEMAS[game]}"."${table}"`;
}
