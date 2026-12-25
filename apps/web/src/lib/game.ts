/**
 * The games the site voices, each with text of its own (docs/platform/GAMES.md). Era, Forever and
 * TBC Anniversary are one game: they share Classic's quests, and TBC adds to them.
 *
 * Node-free, for client components.
 */
import { clientOf, type ClientFamily } from "@/lib/contributions/client";

export const GAMES = ["classic", "retail"] as const;

export type Game = (typeof GAMES)[number];

/** The game of an address that names no team, and of a client that says nothing of its own. */
export const DEFAULT_GAME: Game = "classic";

/** The games' own names, the same in every language. */
export const GAME_LABELS: Record<Game, string> = { classic: "Classic", retail: "Retail" };

export function isGame(value: unknown): value is Game {
  return typeof value === "string" && (GAMES as readonly string[]).includes(value);
}

export function gameOfClient(family: ClientFamily | null): Game {
  return family === "retail" ? "retail" : DEFAULT_GAME;
}

/** The game whose client sent an envelope, by its `build` field. */
export function gameOfBuild(build: string | null | undefined): Game {
  return gameOfClient(clientOf(build).family);
}
