/**
 * The games the site voices, each with text of its own (docs/platform/GAMES.md). Era, Forever and
 * TBC Anniversary are one game: they share Classic's quests, and TBC adds to them.
 *
 * Node-free, for client components.
 */
import type { ClientFamily } from "@/lib/contributions/client";

export const GAMES = ["classic", "retail"] as const;

export type Game = (typeof GAMES)[number];

/** The game of an address that names no team, and of a client that says nothing of its own. */
export const DEFAULT_GAME: Game = "classic";

export function gameOfClient(family: ClientFamily | null): Game {
  return family === "retail" ? "retail" : DEFAULT_GAME;
}
