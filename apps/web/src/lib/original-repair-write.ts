/**
 * Writing what original-repair.ts plans, one section and language in one transaction. The client acts
 * as every team, since one move reaches all of a language's teams.
 *
 * In bulk statements: a language is thousands of rows, and a round trip for each would hold their
 * locks for minutes.
 */
import type { PoolClient } from "pg";

import type { Lang } from "@/lib/lang";

export type Section = "quests" | "readables" | "places" | "bosses";

/** An override a move writes or marks as seen, and the row there before it, if any. */
export type MoveOverride = {
  teamId: string;
  /** The file of a quest line, the line's id elsewhere. */
  key: string;
  text: string;
  originalHash: string | null;
  spokenHashes: string[] | null;
  was: { text: string; originalHash: string | null } | null;
};

export type Move = {
  lineId: string;
  /** Null outside quests. */
  variant: number | null;
  before: string;
  after: string;
  /** A place's short text, null elsewhere. */
  short: string | null;
  generatable: boolean;
  skipReason: string | null;
  overrides: MoveOverride[];
};

/** An id is a number in a process that loaded the places pipeline's database module, text in any other. */
export type Caption = { id: string | number; before: string; after: string; was: number[] | null; times: number[] | null };

/** What was written, which is all undoMoves needs. */
export type Written = {
  section: Section;
  lang: Lang;
  lines: { oldId: string; newId: string }[];
  overrides: MoveOverride[];
  captions: Caption[];
  /** Lines left as they are: somebody changed the line or one of its overrides since the plan. */
  skipped: string[];
};

export const MOVED = "voice directions moved to the overrides";

const SECTIONS = {
  quests: { table: "quest_line", text: "text", voiceable: true },
  readables: { table: "book_line", text: "text", voiceable: true },
  places: { table: "lore_line", text: "full", voiceable: false },
} as const;

// A boss's stories had none when this was written, and its table has another shape.
function shapeOf(section: Section) {
  if (section === "bosses") throw new Error("moving a boss story's directions is not written");
  return SECTIONS[section];
}

const overrideTable = (section: Section) =>
  section === "quests" ? { table: "line_override", key: "file", of: "true" } : { table: "text_override", key: "lineId", of: `"source" = '${section}'` };

type Client = Pick<PoolClient, "query">;

/** `moves` and `captions` written, save the lines that changed since they were planned. */
export async function writeMoves(
  client: Client,
  section: Section,
  lang: Lang,
  moves: readonly Move[],
  captions: readonly Caption[],
): Promise<Written> {
  const { table, text, voiceable } = shapeOf(section);
  const at = overrideTable(section);
  const variant = section === "quests" ? `l."variant"` : "0";

  const { rows: locked } = await client.query<{ n: number; id: string }>(
    `select i."n", l."id"::text as "id"
       from jsonb_to_recordset($1::jsonb) as i("n" int, "lineId" text, "variant" int, "before" text)
       join "${table}" l on l."lineId" = i."lineId" and ${variant} = i."variant" and l."lang" = $2 and l."isCurrent"
      where l."${text}" = i."before"
        for update of l`,
    [JSON.stringify(moves.map((move, n) => ({ n, lineId: move.lineId, variant: move.variant ?? 0, before: move.before }))), lang],
  );
  const idOf = new Map(locked.map((row) => [row.n, row.id]));

  const planned = moves.flatMap((move, n) => move.overrides.map((o) => ({ n, teamId: o.teamId, key: o.key, was: o.was })));
  const { rows: there } = await client.query<{ n: number; text: string; originalHash: string | null; key: string; teamId: string }>(
    `select i."n", i."key", i."teamId", o."text", o."originalHash"
       from jsonb_to_recordset($1::jsonb) as i("n" int, "teamId" uuid, "key" text)
       join "${at.table}" o on o."teamId" = i."teamId" and o."lang" = $2 and ${at.of} and o."${at.key}" = i."key"
        for update of o`,
    [JSON.stringify(planned), lang],
  );
  const now = new Map(there.map((row) => [`${row.n} ${row.teamId} ${row.key}`, row]));
  for (const { n, teamId, key, was } of planned) {
    const row = now.get(`${n} ${teamId} ${key}`);
    if ((row?.text ?? null) !== (was?.text ?? null) || (row?.originalHash ?? null) !== (was?.originalHash ?? null)) idOf.delete(n);
  }

  const writing = moves.flatMap((move, n) => (idOf.has(n) ? [{ ...move, oldId: idOf.get(n)! }] : []));
  await client.query(`update "${table}" set "isCurrent" = false where "id" = any($1::bigint[])`, [writing.map((move) => move.oldId)]);
  const { rows: lines } = await client.query<{ oldId: string; newId: string }>(
    // The whole row is copied, so a column added later is carried along too.
    `with "input" as (
       select * from jsonb_to_recordset($1::jsonb)
         as i("oldId" bigint, "after" text, "short" text, "generatable" boolean, "skipReason" text)
     ), "copied" as (
       select i.*, nextval(pg_get_serial_sequence('"${table}"', 'id')) as "newId", l as "row",
              (select max(v."version") + 1 from "${table}" v
                where v."lineId" = l."lineId" and v."lang" = l."lang"${section === "quests" ? ` and v."variant" = l."variant"` : ""}) as "version"
         from "input" i join "${table}" l on l."id" = i."oldId"
     ), "written" as (
       insert into "${table}"
       select (jsonb_populate_record(c."row", jsonb_build_object(
                'id', c."newId", 'version', c."version", 'isCurrent', true, 'origin', 'edited', '${text}', c."after",
                'editedBy', null, 'note', $2::text, 'createdAt', now()
                ${voiceable ? `, 'generatable', c."generatable", 'skipReason', c."skipReason"` : `, 'short', c."short"`}))).*
         from "copied" c
     )
     select "oldId"::text as "oldId", "newId"::text as "newId" from "copied"`,
    [JSON.stringify(writing), MOVED],
  );

  const overrides = writing.flatMap((move) => move.overrides.map((o) => ({ ...o, lineId: move.lineId })));
  await client.query(
    section === "quests"
      ? `insert into "line_override" ("teamId", "lang", "file", "lineId", "text", "originalHash", "spokenHashes")
         select i."teamId", $2, i."key", i."lineId", i."text", i."originalHash", i."spokenHashes"
           from jsonb_to_recordset($1::jsonb) as i("teamId" uuid, "key" text, "lineId" text, "text" text, "originalHash" text, "spokenHashes" text[])
         on conflict ("teamId", "lang", "file") do update set "originalHash" = excluded."originalHash", "updatedAt" = now()
           where "line_override"."text" = excluded."text"`
      : `insert into "text_override" ("teamId", "lang", "source", "lineId", "text", "originalHash", "spokenHash", "spokenHashes")
         select i."teamId", $2, '${section}', i."key", i."text", i."originalHash", i."spokenHashes"[1], i."spokenHashes"
           from jsonb_to_recordset($1::jsonb) as i("teamId" uuid, "key" text, "text" text, "originalHash" text, "spokenHashes" text[])
         on conflict ("teamId", "lang", "source", "lineId") do update set "originalHash" = excluded."originalHash", "updatedAt" = now()
           where "text_override"."text" = excluded."text"`,
    [JSON.stringify(overrides), lang],
  );

  const changed = await writeCaptions(client, captions);
  return {
    section,
    lang,
    lines,
    overrides: overrides.map(({ lineId: _, ...o }) => o),
    captions: changed,
    skipped: moves.flatMap((move, n) => (idOf.has(n) ? [] : [move.lineId])),
  };
}

/** Answers the captions it wrote. */
async function writeCaptions(client: Client, captions: readonly Caption[]): Promise<Caption[]> {
  const { rows } = await client.query<{ n: number }>(
    `update "take" t set "shownText" = i."after", "wordTimes" = i."times"
       from jsonb_to_recordset($1::jsonb) as i("n" int, "id" bigint, "before" text, "after" text, "times" real[])
      where t."id" = i."id" and t."shownText" = i."before"
     returning i."n"`,
    [JSON.stringify(captions.map((caption, n) => ({ ...caption, n })))],
  );
  return rows.map((row) => captions[row.n]);
}

/** Puts back what `written` changed, save what somebody changed since. Answers how many of each it put back. */
export async function undoMoves(client: Client, written: Written): Promise<{ lines: number; overrides: number; captions: number }> {
  const { section, lang } = written;
  const { table } = shapeOf(section);
  const at = overrideTable(section);
  const { rows: live } = await client.query<{ id: string }>(
    `update "${table}" set "isCurrent" = false where "id" = any($1::bigint[]) and "isCurrent" returning "id"::text as "id"`,
    [written.lines.map((line) => line.newId)],
  );
  const ours = new Set(live.map((row) => row.id));
  await client.query(`update "${table}" set "isCurrent" = true where "id" = any($1::bigint[])`, [
    written.lines.filter((line) => ours.has(line.newId)).map((line) => line.oldId),
  ]);

  const input = `jsonb_to_recordset($1::jsonb) as i("teamId" uuid, "key" text, "text" text, "originalHash" text, "old" text)`;
  const same = `o."teamId" = i."teamId" and o."lang" = $2 and ${at.of} and o."${at.key}" = i."key"
                and o."text" = i."text" and o."originalHash" = i."originalHash"`;
  const rowsOf = (marked: boolean) =>
    JSON.stringify(written.overrides.filter((o) => (o.was !== null) === marked).map((o) => ({ ...o, old: o.was?.originalHash ?? null })));
  const removed = await client.query(`delete from "${at.table}" o using ${input} where ${same}`, [rowsOf(false), lang]);
  const unmarked = await client.query(
    `update "${at.table}" o set "originalHash" = i."old", "updatedAt" = now() from ${input} where ${same}`,
    [rowsOf(true), lang],
  );
  const captions = await writeCaptions(
    client,
    written.captions.map(({ id, before, after, was }) => ({ id, before: after, after: before, was: null, times: was })),
  );
  return { lines: ours.size, overrides: (removed.rowCount ?? 0) + (unmarked.rowCount ?? 0), captions: captions.length };
}
