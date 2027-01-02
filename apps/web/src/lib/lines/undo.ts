/**
 * Undoing a delete: a line's text, or a speaker taken off a line, put back from the rows
 * "deletion" kept. Refused once something else has taken their place, since the old rows would
 * then overwrite or contradict newer work.
 *
 * Voice jobs the delete cancelled stay cancelled: bringing them back would spend credits on a
 * click that only meant to restore text.
 */
import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { lockReadables } from "@/lib/contributions/accept";
import { momentOf } from "@/lib/contributions/naming";
import { ALL_TEAMS, withTeam } from "@/lib/db";
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { forgetLine } from "@/lib/lines/delete";
import type { Deletion, LineSnapshot, Row, SpeakerSnapshot } from "@/lib/lines/deletion-log";
import { lockLine, momentVoices, ORD_FLOOR } from "@/lib/quests/speakers";
import type { LineSource } from "@/lib/sections";
import { isGameTable, tableOf } from "@/lib/tables";

export type UndoOutcome = { ok: true } | { ok: false; reason: "unknown" | "changed" | "order"; message: string };

const CHANGED: UndoOutcome = {
  ok: false,
  reason: "changed",
  message: "This line has changed since, so the delete cannot be undone",
};

const OUT_OF_ORDER: UndoOutcome = {
  ok: false,
  reason: "order",
  message: "This line was deleted again after this, in another language. Undo that delete first",
};

/** Each section's table of text, and the column naming the line in it. */
const TEXT: Record<LineSource, { table: "quest_line" | "book_line" | "lore_line" | "boss_line"; key: string }> = {
  quests: { table: "quest_line", key: "lineId" },
  readables: { table: "book_line", key: "lineId" },
  places: { table: "lore_line", key: "lineId" },
  bosses: { table: "boss_line", key: "bossId" },
};

/** `deletedAt` is Postgres's own text, which keeps the microseconds a Date drops. */
type Recorded = Deletion & { deletedAt: string };

export async function undoDeletion(id: string, by: string): Promise<UndoOutcome> {
  let undone: Deletion | null = null;
  const outcome = await withTeam(ALL_TEAMS, async (client): Promise<UndoOutcome> => {
    const { rows } = await client.query<Recorded>(
      `select "kind", "game", "lang", "source", "subject", "snapshot", "deletedAt"::text from "deletion"
        where "id" = $1 and "undoneAt" is null for update`,
      [id],
    );
    const deletion = rows[0];
    if (!deletion) return { ok: false, reason: "unknown", message: "This delete was already undone" };

    const { game, lang, source, subject } = deletion;
    // A refusal comes before any write: returning commits.
    const refused =
      deletion.kind === "line"
        ? await restoreLine(client, deletion, deletion.snapshot)
        : await restoreSpeaker(client, game, subject, deletion.snapshot);
    if (refused) return refused;

    await client.query(`update "deletion" set "undoneAt" = now(), "undoneBy" = $2 where "id" = $1`, [id, by]);
    await recordActivity(
      deletion.kind === "line"
        ? { kind: "line.undeleted", lang, actorId: by, source, subject, lineId: subject, detail: {} }
        : { kind: "npc.speaker_added", lang, actorId: by, subject, detail: deletion.snapshot.npc },
      client,
    );
    undone = deletion;
    return { ok: true };
  });
  // After the commit: a memo built before it would hold the line as still deleted.
  if (undone) forgetLine((undone as Deletion).source, (undone as Deletion).lang);
  return outcome;
}

async function restoreLine(
  client: PoolClient,
  deletion: Recorded,
  snapshot: LineSnapshot,
): Promise<UndoOutcome | null> {
  const { game, source, lang, subject: lineId, deletedAt } = deletion;
  // The moment's lock, which an accept of any of its sides takes.
  if (source === "quests") await lockLine(client, momentOf(lineId));
  if (source === "readables") await lockReadables(client);

  const { table, key } = TEXT[source];
  const { rows: written } = await client.query(
    `select 1 from ${tableOf(game, table)} where "${key}" = $1 and "lang" = $2 limit 1`,
    [snapshot[table][0][key], lang],
  );
  if (written.length) return CHANGED;
  if (source === "quests" && (await momentRewritten(client, game, lang, lineId, deletedAt))) return CHANGED;
  if (snapshot.book_page?.length && (await pageSlotTaken(client, game, snapshot.book_page[0]))) return CHANGED;
  if (await laterDeleteHoldsShared(client, deletion)) return OUT_OF_ORDER;

  const { quest_line_speaker: speakers = [], ...tables } = snapshot;
  for (const [name, rows] of Object.entries(tables)) {
    // Only the text must go back whole. The rest yields to whatever was decided since.
    await putBack(client, qualified(game, name), rows, name === table ? "" : conflictOf(name));
  }
  const { rows: spoken } = await client.query<{ lang: string }>(
    `select distinct "lang" from ${tableOf(game, "quest_line_speaker")} where "lineId" = $1`,
    [lineId],
  );
  const taken = new Set(spoken.map((row) => row.lang));
  await putBackSpeakers(client, game, speakers.filter((row) => !taken.has(row.lang as string)));
  return null;
}

/**
 * Whether the moment gained another side in the language since: a plain line's text accepted anew
 * as `:m` and `:f`, or the reverse. Sides that were there at the delete do not count, however
 * recently they were edited.
 */
async function momentRewritten(
  client: PoolClient,
  game: Game,
  lang: Lang,
  lineId: string,
  deletedAt: string,
): Promise<boolean> {
  const { rows } = await client.query(
    `select 1 from ${tableOf(game, "quest_line")}
      where "lang" = $1 and "lineId" = any($2::text[])
      group by "lineId" having min("createdAt") > $3::timestamptz limit 1`,
    [lang, ["", ":m", ":f"].map((side) => momentOf(lineId) + side), deletedAt],
  );
  return rows.length > 0;
}

/**
 * Whether the speakers or the page every language shares went with a later delete of the line, and
 * are still gone. The text alone would be back in the database and nowhere on the site.
 */
async function laterDeleteHoldsShared(client: PoolClient, { game, source, subject, deletedAt }: Recorded): Promise<boolean> {
  const shared = source === "quests" ? "quest_line_speaker" : source === "readables" ? "book_page" : null;
  if (!shared) return false;
  const { rows } = await client.query(
    `select 1 from "deletion"
      where "kind" = 'line' and "game" = $1 and "source" = $2 and "subject" = $3
        and "deletedAt" > $4::timestamptz and "undoneAt" is null
        and jsonb_array_length("snapshot"->$5) > 0
        and not exists (select 1 from ${tableOf(game, shared)} where "lineId" = $3)
      limit 1`,
    [game, source, subject, deletedAt, shared],
  );
  return rows.length > 0;
}

/** Whether another page now stands where this one stood, or this page's id is in use again. */
async function pageSlotTaken(client: PoolClient, game: Game, page: Row): Promise<boolean> {
  const { rows } = await client.query(
    `select 1 from ${tableOf(game, "book_page")}
      where "bookId" = $1 and "pageNumber" = $2 and "aliasOf" is null and "lineId" <> $3 limit 1`,
    [page.bookId, page.pageNumber, page.lineId],
  );
  return rows.length > 0;
}

/** "book_page" has a deferrable constraint, which a bare `on conflict` refuses to check. */
function conflictOf(table: string): string {
  return table === "book_page" ? `on conflict ("lineId") do nothing` : "on conflict do nothing";
}

function qualified(game: Game, table: string): string {
  return isGameTable(table) ? tableOf(game, table) : `"${table}"`;
}

async function putBack(client: PoolClient, table: string, rows: Row[], conflict = ""): Promise<void> {
  if (!rows.length) return;
  await client.query(
    `insert into ${table} select * from jsonb_populate_recordset(null::${table}, $1::jsonb) ${conflict}`,
    [JSON.stringify(rows)],
  );
}

async function restoreSpeaker(client: PoolClient, game: Game, moment: string, snapshot: SpeakerSnapshot): Promise<UndoOutcome | null> {
  await lockLine(client, moment);
  const spell = (rows: SpeakerSnapshot["left"]) => rows.map(({ id, voice }) => `${id}:${voice}`).join();
  if (spell(await momentVoices(game, client, moment)) !== spell(snapshot.left)) return CHANGED;

  for (const { id, voice } of snapshot.heirs) {
    await client.query(`update ${tableOf(game, "quest_line_speaker")} set "voice" = $2 where "id" = $1`, [id, voice]);
  }
  await putBackSpeakers(client, game, snapshot.speakers);
  await client.query(
    `delete from ${tableOf(game, "quest_line_speaker_removed")} where "moment" = $1 and "npcType" = $2 and "npcId" = $3`,
    [moment, snapshot.npc.npcType, snapshot.npc.npcId],
  );
  return null;
}

/**
 * Speaker rows, each at its old `ord` where that is free. Only the last `ord` of a language is
 * ever handed out again, so a row that lost its own was last, and still is at the new end.
 */
async function putBackSpeakers(client: PoolClient, game: Game, speakers: Row[]): Promise<void> {
  if (!speakers.length) return;
  const table = tableOf(game, "quest_line_speaker");
  await client.query(`select pg_advisory_xact_lock(hashtext('quest_line_speaker.contributed_ord'))`);
  for (const row of [...speakers].sort((a, b) => Number(a.ord) - Number(b.ord))) {
    const { rows } = await client.query<{ ord: number }>(
      `select case when exists (select 1 from ${table} where "lang" = $1 and "ord" = $2::integer)
                   then greatest((select max("ord") + 1 from ${table} where "lang" = $1), $3::integer)
                   else $2::integer end as "ord"`,
      [row.lang, row.ord, ORD_FLOOR],
    );
    await putBack(client, table, [{ ...row, ord: rows[0].ord }]);
  }
}
