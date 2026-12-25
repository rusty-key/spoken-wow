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

/** The `## Interface:` line of a game's packs. A client may not load a pack that leaves it out. */
const INTERFACES = { classic: "11509, 20506, 16001", retail: "120105, 120107" };

/**
 * What the Manager's channel says a game's packs are made for, in the Manager's names
 * (apps/manager/src/shared/clients.ts). Classic's say nothing, which the Manager reads as every
 * Classic client: the packs published before the list existed have none.
 */
const CLIENTS = { classic: null, retail: ["retail"] };

function known(game) {
  if (!isGame(game)) throw new Error(`${game} is not a game (expected one of ${GAMES.join(", ")})`);
  return game;
}

export const interfaceOf = (game) => INTERFACES[known(game)];

export const clientsOf = (game) => CLIENTS[known(game)];

/**
 * `table` of `game`, quoted for SQL. The game is always an argument: a query that left it to the
 * connection's search_path would silently read Classic for a Retail team.
 */
export function tableOf(game, table) {
  return `"${SCHEMAS[known(game)]}"."${table}"`;
}
