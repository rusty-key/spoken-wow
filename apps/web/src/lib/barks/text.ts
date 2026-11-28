// A bark's text in one language: its versions, and the writes that change them, as boss stories
// are written (lib/bosses/story.ts). One current row per (game file, type, language); the next
// version is the highest plus one; an unchanged text records nothing. The activity rows say
// source 'quests', the section a bark's takes and releases belong to.

import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { query } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { withTextTeam } from "@/lib/teams/store";

import type { BarkKind } from "./catalogue";

export type BarkKey = { gameFile: number; race: string; gender: string; flavor: string | null };

/** The game file and type an `n:` id names, or null for any other id. */
export function parseBarkLineId(lineId: string): BarkKey | null {
  const match = /^n:(-?\d+):([a-z0-9]+)-(male|female)(?:-([a-z0-9]+))?$/.exec(lineId);
  return match ? { gameFile: Number(match[1]), race: match[2], gender: match[3], flavor: match[4] ?? null } : null;
}

export type BarkVersion = {
  lineId: string;
  version: number;
  isCurrent: boolean;
  origin: "extracted" | "edited";
  text: string;
  editedBy: string | null;
  note: string | null;
  createdAt: string;
};

type Row = Omit<BarkVersion, "lineId" | "createdAt"> & { createdAt: Date; kind: BarkKind; originalText: string };

const COLUMNS = `"version", "isCurrent", "origin", "text", "editedBy", "note", "createdAt", "kind", "originalText"`;
const WHERE = `"gameFile" = $1 and "race" = $2 and "gender" = $3 and "flavor" is not distinct from $4 and "lang" = $5`;

function toVersion(lineId: string, { kind: _kind, originalText: _original, ...row }: Row): BarkVersion {
  return { lineId, ...row, createdAt: row.createdAt.toISOString() };
}

export class BarkConflict extends Error {}
export class BarkMissing extends Error {}

function keyOf(lineId: string): BarkKey {
  const key = parseBarkLineId(lineId);
  if (!key) throw new BarkMissing(`${lineId} is not a bark`);
  return key;
}

const params = (key: BarkKey, lang: Lang) => [key.gameFile, key.race, key.gender, key.flavor, lang];

/** The bark's rows, locked, so two first saves cannot both claim the next version. */
async function lockRows(client: PoolClient, lineId: string, lang: Lang): Promise<{ key: BarkKey; rows: Row[] }> {
  const key = keyOf(lineId);
  const { rows } = await client.query<Row>(
    `select ${COLUMNS} from "npc_bark" where ${WHERE} order by "version" desc for update`,
    params(key, lang),
  );
  if (!rows.length) throw new BarkMissing(`${lineId} is not a bark on the site`);
  return { key, rows };
}

/** Every version of one bark in one language, newest first. */
export async function barkHistory(lineId: string, lang: Lang): Promise<BarkVersion[]> {
  const key = parseBarkLineId(lineId);
  if (!key) return [];
  const rows = await query<Row>(
    `select ${COLUMNS} from "npc_bark" where ${WHERE} order by "version" desc`,
    params(key, lang),
  );
  return rows.map((row) => toVersion(lineId, row));
}

/** A person's text as the bark's new live version. `expectedVersion` makes two editors a conflict. */
export async function saveBark(args: {
  lang: Lang;
  lineId: string;
  text: string;
  note?: string | null;
  editedBy: string;
  expectedVersion?: number | null;
}): Promise<BarkVersion & { wrote: boolean }> {
  const { lang, lineId } = args;
  return withTextTeam(lang, async (client, team) => {
    const { key, rows } = await lockRows(client, lineId, lang);
    const current = rows.find((row) => row.isCurrent);
    if (current && args.expectedVersion != null && args.expectedVersion !== current.version) {
      throw new BarkConflict(`this bark moved to v${current.version} while you were editing it`);
    }
    const text = args.text.trim();
    if (!text) throw new Error("the text cannot be empty");
    if (current && text === current.text) return { ...toVersion(lineId, current), wrote: false };

    const version = rows[0].version + 1;
    const note = args.note?.trim() || null;
    await client.query(`update "npc_bark" set "isCurrent" = false where ${WHERE} and "isCurrent"`, params(key, lang));
    const { rows: inserted } = await client.query<Row>(
      `insert into "npc_bark" ("gameFile", "race", "gender", "flavor", "lang", "kind", "version", "isCurrent",
                               "origin", "text", "originalText", "editedBy", "note")
       values ($1, $2, $3, $4, $5, $6, $7, true, 'edited', $8, $9, $10, $11)
       returning ${COLUMNS}`,
      [...params(key, lang), rows[0].kind, version, text, rows[0].originalText, args.editedBy, note],
    );
    await recordActivity(
      { team, kind: "text.edited", lang, actorId: args.editedBy, source: "quests", subject: lineId, lineId,
        detail: { version, text, note } },
      client,
    );
    return { ...toVersion(lineId, inserted[0]), wrote: true };
  });
}

/** Puts an earlier version back by moving the live flag. */
export async function restoreBark(lineId: string, version: number, lang: Lang, by: string | null): Promise<BarkVersion> {
  return withTextTeam(lang, async (client, team) => {
    const { key, rows } = await lockRows(client, lineId, lang);
    if (!rows.some((row) => row.version === version)) throw new BarkMissing(`${lineId} has no version ${version}`);
    const was = rows.find((row) => row.isCurrent)?.version ?? null;
    // Two statements: the partial unique index is checked per row.
    await client.query(`update "npc_bark" set "isCurrent" = false where ${WHERE} and "isCurrent"`, params(key, lang));
    const { rows: restored } = await client.query<Row>(
      `update "npc_bark" set "isCurrent" = true where ${WHERE} and "version" = $6 returning ${COLUMNS}`,
      [...params(key, lang), version],
    );
    await recordActivity(
      { team, kind: "text.restored", lang, actorId: by, source: "quests", subject: lineId, lineId,
        detail: { version, from: was } },
      client,
    );
    return toVersion(lineId, restored[0]);
  });
}
