// The lore corpus as the explorer sees it: the live text of every line, its history,
// and the one write that changes it.
//
// SERVER ONLY. catalogue.ts builds the explorer's catalogue from what this returns, so
// an edit is visible the moment it is saved. The Lua files under addon/ZoneLore/Data are
// an export of this table, never an input to it.

import "server-only";

import { auditDetail, type ApiAudit } from "@/lib/activity/kinds";
import { recordActivity } from "@/lib/activity/store";
import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import { tableOf } from "@/lib/tables";
import { gameOf, withTextTeam } from "@/lib/teams/store";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { assertOriginal } from "@/lib/original-text";
import { makeShort } from "./tools";

/** The live text of one line. */
export type LoreLine = {
  lineId: string;
  version: number;
  origin: "scraped" | "edited" | "scraped-rewritten" | "translated";
  name: string;
  full: string;
  short: string;
  shortIsManual: boolean;
  source: string | null;
  editedBy: string | null;
  note: string | null;
  createdAt: string;
};

/** One entry in a line's history, as the dialog lists them. */
export type LoreVersion = LoreLine & { isCurrent: boolean };

type Row = Omit<LoreLine, "createdAt"> & { createdAt: Date; isCurrent: boolean };

function toVersion(row: Row): LoreVersion {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

const COLUMNS = `"lineId", "version", "isCurrent", "origin", "name", "full", "short",
                 "shortIsManual", "source", "editedBy", "note", "createdAt"`;

// Every read and write names its language. The lore is English today, and while it was the
// only language nothing selected on the column; the partial unique index is on
// (lineId, lang), so the first translated row would otherwise have made every query below
// return two live versions of a line.

/** A line's structure alongside its text: what the catalogue is built from. */
export type CorpusRow = {
  lineId: string;
  mapID: number;
  kind: "zone" | "subzone";
  key: string | null;
  name: string;
  full: string;
  short: string;
  source: string | null;
};

/**
 * Every line, in the order the Lua export writes them.
 *
 * The order is load-bearing rather than cosmetic. `assignFiles` resolves a slug
 * collision in favour of whichever entry it reaches first, so a catalogue built in a
 * different order than the export could hand the same line a different audio path --
 * and the addon resolves a clip by path. Zones before subzones, each by mapID, then by
 * key in code-unit order, is what tools/lore/lua.mjs emits; `collate "C"` is what makes
 * Postgres agree with JavaScript's `<` on the keys.
 */
export async function corpusRows(game: Game, lang: Lang = BASE_LANG): Promise<CorpusRow[]> {
  return query<CorpusRow>(
    `select "lineId", "mapID", "kind", "key", "name", "full", "short", "source"
       from ${tableOf(game, "lore_line")}
      where "isCurrent" and "lang" = $1
      order by ("kind" = 'subzone'), "mapID", "key" collate "C"`,
    [lang],
  );
}

/**
 * The live version of every line, keyed by lineId.
 */
export async function currentLore(game: Game, lang: Lang = BASE_LANG): Promise<Map<string, LoreLine>> {
  const rows = await query<Row>(
    `select ${COLUMNS} from ${tableOf(game, "lore_line")} where "isCurrent" and "lang" = $1`,
    [lang],
  );
  return new Map(rows.map((row) => [row.lineId, toVersion(row)]));
}

/** Every version of one line, newest first. */
export async function loreHistory(
  lineId: string,
  lang: Lang = BASE_LANG,
): Promise<LoreVersion[]> {
  const game = await gameOf(lang);
  const rows = await query<Row>(
    `select ${COLUMNS} from ${tableOf(game, "lore_line")}
      where "lineId" = $1 and "lang" = $2
      order by "version" desc`,
    [lineId, lang],
  );
  return rows.map(toVersion);
}

export class LoreConflict extends Error {}
export class LoreMissing extends Error {}

/**
 * Saves a rewritten line as a new live version.
 *
 * `expectedVersion` is optimistic concurrency, not ceremony: the dialog holds the text
 * it loaded, and two editors on the same line would otherwise silently overwrite each
 * other with a full paragraph rather than a field. Sending the version the edit started
 * from turns that into a 409 the second person can see.
 *
 * The structural fields are copied from the current version rather than accepted from
 * the caller. Which subzones exist and what they are keyed on is the scraper's business,
 * and an API that let a text edit move a line to another uiMapID would be one bad
 * request away from a line the addon can never look up.
 *
 */
export async function saveLore(args: {
  lineId: string;
  full: string;
  short?: string | null;
  note?: string | null;
  editedBy: string;
  expectedVersion?: number | null;
  lang?: Lang;
  audit?: ApiAudit;
}): Promise<LoreVersion & { wrote: boolean }> {
  const lang = args.lang ?? BASE_LANG;
  const game = await gameOf(lang);
  return withTextTeam(lang, async (client, team) => {
    const { rows: currentRows } = await client.query<Row & { mapID: number; kind: string; key: string | null }>(
      `select ${COLUMNS}, "mapID", "kind", "key" from ${tableOf(game, "lore_line")}
        where "lineId" = $1 and "lang" = $2 and "isCurrent" for update`,
      [args.lineId, lang],
    );
    const current = currentRows[0];

    // What the new version's structure is copied from: the row it replaces, or for the first
    // translation of a line, the English one -- which subzones exist and what they are keyed
    // on is the same in every language.
    let structure = current;
    if (!structure && lang !== BASE_LANG) {
      const { rows: english } = await client.query<
        Row & { mapID: number; kind: string; key: string | null }
      >(
        `select ${COLUMNS}, "mapID", "kind", "key" from ${tableOf(game, "lore_line")}
          where "lineId" = $1 and "lang" = $2 and "isCurrent"`,
        [args.lineId, BASE_LANG],
      );
      structure = english[0];
    }
    if (!structure) {
      throw new LoreMissing(
        `${args.lineId} is not in lore_line -- seed the table with: make lore-import`,
      );
    }

    if (
      current &&
      args.expectedVersion !== undefined &&
      args.expectedVersion !== null &&
      args.expectedVersion !== current.version
    ) {
      throw new LoreConflict(
        `this line moved to v${current.version} while you were editing it`,
      );
    }

    const full = args.full.trim();
    if (!full) throw new Error("the text cannot be empty");
    // Nobody types a place name: it is the client's, and the scraper's.
    const name = structure.name;

    // A save that changes nothing must not spend a version number: the history is a
    // record of what the text has been, not of who opened the dialog.
    if (current && full === current.full && (args.short ?? null) === null) {
      return { ...toVersion(current), wrote: false };
    }

    const shortIsManual = typeof args.short === "string" && args.short.trim() !== "";
    const short = shortIsManual ? args.short!.trim() : makeShort(full);

    // Lore is Spoken's own prose, so no bracket in it is the game's.
    assertOriginal(full, { game: [] });
    assertOriginal(short, { game: [] });

    const { rows: maxRows } = await client.query<{ version: string }>(
      `select coalesce(max("version"), 0) as "version"
         from ${tableOf(game, "lore_line")} where "lineId" = $1 and "lang" = $2`,
      [args.lineId, lang],
    );
    const version = Number(maxRows[0].version) + 1;

    await client.query(
      `update ${tableOf(game, "lore_line")} set "isCurrent" = false
        where "lineId" = $1 and "lang" = $2 and "isCurrent"`,
      [args.lineId, lang],
    );

    const { rows: inserted } = await client.query<Row>(
      `insert into ${tableOf(game, "lore_line")}
         ("lineId", "version", "isCurrent", "origin", "mapID", "kind", "key",
          "name", "full", "short", "shortIsManual", "source", "editedBy", "note", "lang")
       values ($1, $2, true, 'edited', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       returning ${COLUMNS}`,
      [
        args.lineId,
        version,
        structure.mapID,
        structure.kind,
        structure.key,
        name,
        full,
        short,
        shortIsManual,
        // The source rides along unchanged. An edit of wiki text is a derivative of it,
        // so the attribution and the CC BY-SA licence follow the edit; only prose with
        // no wiki ancestor has no source, and that is decided when the row is created.
        structure.source,
        args.editedBy,
        args.note?.trim() || null,
        lang,
      ],
    );
    await recordActivity(
      {
        team,
        kind: "text.edited",
        lang,
        actorId: args.editedBy,
        source: "places",
        subject: args.lineId,
        lineId: args.lineId,
        detail: {
          version,
          text: full,
          short,
          note: args.note?.trim() || null,
          ...auditDetail(args.audit, current?.version ?? null),
        },
      },
      client,
    );

    return { ...toVersion(inserted[0]), wrote: true };
  });
}

/**
 * Puts an earlier version back.
 *
 * Moves the live flag rather than inserting a copy, which is what `restore` means for a
 * take too: the history is the set of texts this line has had, and restoring is a
 * statement about which of them is right, not a new one.
 *
 * Which is the one change that moves no id and inserts no row, and so the reason the
 * catalogue's stamp counts the live ids rather than just the rows. See the note on the
 * memo in catalogue.ts.
 *
 * `by` is who asked, for the activity log: moving the flag writes nothing that names them.
 */
export async function restoreLore(
  lineId: string,
  version: number,
  lang: Lang,
  by: string | null,
): Promise<LoreVersion> {
  const game = await gameOf(lang);
  return withTextTeam(lang, async (client, team) => {
    const { rows } = await client.query<Row>(
      `select ${COLUMNS} from ${tableOf(game, "lore_line")}
        where "lineId" = $1 and "lang" = $3 and "version" = $2 for update`,
      [lineId, version, lang],
    );
    if (!rows[0]) throw new LoreMissing(`${lineId} has no version ${version}`);
    assertOriginal(rows[0].full, { game: [] });
    assertOriginal(rows[0].short, { game: [] });

    const { rows: was } = await client.query<{ version: number }>(
      `update ${tableOf(game, "lore_line")} set "isCurrent" = false
        where "lineId" = $1 and "lang" = $2 and "isCurrent"
        returning "version"`,
      [lineId, lang],
    );
    const { rows: restored } = await client.query<Row>(
      `update ${tableOf(game, "lore_line")} set "isCurrent" = true
        where "lineId" = $1 and "lang" = $3 and "version" = $2
        returning ${COLUMNS}`,
      [lineId, version, lang],
    );
    await recordActivity(
      {
        team,
        kind: "text.restored",
        lang,
        actorId: by,
        source: "places",
        subject: lineId,
        lineId,
        detail: { version, from: was[0]?.version ?? null },
      },
      client,
    );

    return toVersion(restored[0]);
  });
}

/**
 * Takes a first translation back, so the line reads as untranslated again. Restoring cannot,
 * since there is no earlier version to move to, and the row stays as the record of what it said.
 */
export async function retireLore(lineId: string, version: number, lang: Lang, by: string | null): Promise<void> {
  const game = await gameOf(lang);
  return withTextTeam(lang, async (client, team) => {
    const { rowCount } = await client.query(
      `update ${tableOf(game, "lore_line")} set "isCurrent" = false
        where "lineId" = $1 and "lang" = $2 and "version" = $3 and "isCurrent"`,
      [lineId, lang, version],
    );
    if (!rowCount) throw new LoreConflict(`${lineId} v${version} is not the current text`);
    await recordActivity(
      { team, kind: "text.retired", lang, actorId: by, source: "places", subject: lineId, lineId, detail: { version } },
      client,
    );
  });
}
