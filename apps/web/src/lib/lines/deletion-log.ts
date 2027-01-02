/** What a delete took, kept in "deletion" (migration 0193) so undo.ts can put it back. */
import type { PoolClient } from "pg";

import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import type { LineSource } from "@/lib/sections";

/** A table's row as `to_jsonb` spells it. */
export type Row = Record<string, unknown>;

/** By table name. */
export type LineSnapshot = Record<string, Row[]>;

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

/** Returns the id that undoes the delete. Call it in the delete's transaction. */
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

/** Inserts rows `take` returned. `conflict` is an `on conflict` clause. */
export async function putBack(client: PoolClient, table: string, rows: Row[], conflict = ""): Promise<void> {
  if (!rows.length) return;
  await client.query(
    `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb) ${conflict}`,
    [JSON.stringify(rows)],
  );
}
