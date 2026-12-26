import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import { tableOf } from "@/lib/tables";

export async function questLevels(game: Game): Promise<Map<number, number>> {
  const rows = await query<{ questId: number; level: number }>(
    `select "questId", "level" from ${tableOf(game, "quest_level")}`,
  );
  return new Map(rows.map((row) => [row.questId, row.level]));
}
