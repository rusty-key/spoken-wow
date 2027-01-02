/** What a delete took, kept in "deletion" (migration 0193) so undo.ts can put it back. */
import type { PoolClient } from "pg";

import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import type { LineSource } from "@/lib/sections";

/** A table's row as `to_jsonb` spells it. */
export type Row = Record<string, unknown>;

/** A deleted line's rows, by table. */
export type LineSnapshot = Record<string, Row[]>;

/** A speaker's rows, and what taking it off did to the speakers that stayed. */
export type SpeakerSnapshot = {
  speakers: Row[];
  /** The voices of the rows that inherited one, as they were before. */
  heirs: { id: number; voice: string }[];
  /** The moment's rows right after: an undo is refused once they have changed. */
  left: { id: number; voice: string }[];
  npc: { npcType: string; npcId: number; npcName: string | null };
};

export type Deletion = { game: Game; lang: Lang; source: LineSource; subject: string } & (
  | { kind: "line"; snapshot: LineSnapshot }
  | { kind: "speaker"; snapshot: SpeakerSnapshot }
);

/** Records a delete in its own transaction, and returns the id that undoes it. */
export async function recordDeletion(client: PoolClient, deletion: Deletion, by: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into "deletion" ("kind", "game", "lang", "source", "subject", "snapshot", "deletedBy")
     values ($1, $2, $3, $4, $5, $6, $7) returning "id"`,
    [deletion.kind, deletion.game, deletion.lang, deletion.source, deletion.subject, JSON.stringify(deletion.snapshot), by],
  );
  return rows[0].id;
}

/** Runs `delete from {table} "gone" {rest}` and returns the rows it took. */
export async function take(client: PoolClient, table: string, rest: string, params: unknown[]): Promise<Row[]> {
  const { rows } = await client.query<{ row: Row }>(
    `delete from ${table} "gone" ${rest} returning to_jsonb("gone") as "row"`,
    params,
  );
  return rows.map(({ row }) => row);
}
