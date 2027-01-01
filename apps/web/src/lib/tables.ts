/**
 * The tables that hold a game's text and world, one set per game (docs/platform/GAMES.md), named
 * for SQL. A query takes its game as an argument rather than from the connection's search_path,
 * where a caller that forgot to say would silently read Classic.
 */
import { DEFAULT_GAME, type Game } from "@/lib/game";

/** The Postgres schema each game's tables are in. */
const SCHEMAS: Record<Game, string> = { classic: "public", retail: "retail" };

export const GAME_TABLES = [
  "book_line", "book_page",
  "boss", "boss_instance", "boss_line",
  "broadcast_text", "broadcast_text_share", "broadcast_text_upload", "gossip_broadcast", "gossip_merge",
  "contribution", "contribution_sender",
  "name_contribution", "name_contribution_uploader",
  "entity_name", "flavor", "gender", "language_grant", "lore_line", "missing_audio_hit",
  "npc", "npc_body", "npc_body_suggestion", "npc_body_suggestion_contribution",
  "npc_direction_locale", "npc_resolution", "npc_sex", "npc_sighting",
  "quest_class_word", "quest_corpus_meta", "quest_level", "quest_line", "quest_line_speaker", "quest_line_speaker_removed", "quest_spawn",
  "race",
] as const;

export type GameTable = (typeof GAME_TABLES)[number];

export function isGameTable(table: string): table is GameTable {
  return (GAME_TABLES as readonly string[]).includes(table);
}

/** `table` of `game`, quoted for SQL. */
export function tableOf(game: Game, table: GameTable): string {
  return `"${SCHEMAS[game]}"."${table}"`;
}

/** The game of a shared table's row, by its team. A row with no team is Classic's. */
export function teamGameSql(teamId: string): string {
  return `coalesce((select t."game" from "team" t where t."id" = ${teamId}), '${DEFAULT_GAME}')`;
}
