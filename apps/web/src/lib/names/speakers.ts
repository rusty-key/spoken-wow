/**
 * Who could speak a quest line, found by English name or by id: the creatures, objects and items
 * the corpus names, for an admin answering a contribution that named nobody.
 */
import "server-only";

import { query } from "@/lib/db";
import { BASE_LANG } from "@/lib/lang";
import { NPC_ROW_KINDS, type NpcRowKind } from "@/lib/npc/npc";

export type SpeakerMatch = { npcKind: NpcRowKind; npcId: number; npcName: string };

/** Enough to pick from; a longer list means the search needs more words. */
const LIMIT = 20;

export async function searchSpeakers(text: string): Promise<SpeakerMatch[]> {
  const q = text.trim();
  if (!q) return [];
  const rows = await query<{ kind: NpcRowKind; entityId: string; name: string }>(
    `select "kind", "entityId", "name" from "entity_name"
      where "lang" = $1 and "isCurrent" and "kind" = any($2::text[])
        and ("entityId" = $3 or "name" ilike '%' || $4 || '%' escape '\\')
      order by "entityId" = $3 desc, lower("name") = lower($3) desc, length("name"), "name"
      limit ${LIMIT}`,
    [BASE_LANG, NPC_ROW_KINDS, q, q.replace(/[\\%_]/g, "\\$&")],
  );
  return rows.map((row) => ({ npcKind: row.kind, npcId: Number(row.entityId), npcName: row.name }));
}
