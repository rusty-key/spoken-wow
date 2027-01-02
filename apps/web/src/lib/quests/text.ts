/**
 * Writing a quest line's text in a language other than English: new quest_line versions,
 * the way lib/readables/text.ts writes pages and lib/places/lore.ts writes lore.
 *
 * English is not written here: it stores each $G side already resolved, where another language
 * keeps its tokens for player-words.ts.
 *
 * A line is addressed by its id and variant, because 103 ids name two different texts. The
 * first translation of a line copies its structure -- event, quest, file, player gender --
 * from the English row, since none of that differs by language, and every later one from
 * the row it replaces. The text is the line's original: what players read in captions and the
 * Compendium, and what is voiced where a team has no override. So it holds words alone
 * (lib/original-text.ts). What the client shows (localeText) is carried along untouched by an
 * edit; a correction's text is what a client showed, so it replaces both.
 */
import "server-only";

import type { PoolClient } from "pg";

import { auditDetail, type ApiAudit } from "@/lib/activity/kinds";
import { recordActivity } from "@/lib/activity/store";
import { query } from "@/lib/db";
import { tableOf } from "@/lib/tables";
import { gameOf, withTextTeam } from "@/lib/teams/store";
import { answersQuestMomentSql, baseLineId, momentOf, playerGenderForms } from "@/lib/contributions/naming";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { assertOriginal } from "@/lib/original-text";
import { branchesOnPlayerGender } from "@/lib/player-words";
import { skipReasonFor } from "@/lib/text-gate";

export type QuestTextVersion = {
  lineId: string;
  variant: number;
  version: number;
  isCurrent: boolean;
  origin: "extracted" | "edited" | "contributed" | "community";
  text: string;
  editedBy: string | null;
  note: string | null;
  createdAt: string;
};

type Row = Omit<QuestTextVersion, "createdAt"> & { createdAt: Date };

/** What a new version copies from the row it replaces, or from the English for a first one. */
const STRUCTURE = `"source", "questId", "playerGender", "fileName", "originalText", "localeText"`;
type Structure = Row & {
  source: string;
  questId: number | null;
  playerGender: "m" | "f" | null;
  fileName: string;
  originalText: string;
  localeText: string | null;
};

const COLUMNS = `"lineId", "variant", "version", "isCurrent", "origin", "text", "editedBy",
                 "note", "createdAt"`;

function toVersion(row: Row): QuestTextVersion {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

export class QuestTextConflict extends Error {}
export class QuestTextMissing extends Error {}

function refuseEnglish(lang: Lang): void {
  if (lang === BASE_LANG) {
    throw new Error("English lines are written through quests/moment-rewrite.ts, not here");
  }
}

/**
 * What the game itself says at a moment, for assertOriginal: its English, and what the world
 * database or a player's client has in `lang`.
 */
export async function gameTextsOf(
  client: Pick<PoolClient, "query">,
  game: Game,
  moment: string,
  variant: number,
  lang: Lang,
): Promise<string[]> {
  const { rows } = await client.query<{ text: string }>(
    `select distinct t."text" from ${tableOf(game, "quest_line")} q,
            lateral (values (case when q."lang" = $4 or q."origin" = 'extracted' then q."text" end),
                            (q."localeText"), (q."originalText")) as t("text")
      where ${answersQuestMomentSql(`q."lineId"`, "$1")} and q."variant" = $2
        and (q."lang" = $3 or q."lang" = $4 and q."isCurrent") and t."text" is not null`,
    [moment, variant, lang, BASE_LANG],
  );
  return rows.map((row) => row.text);
}

/**
 * A line's versions, newest first. For a side of a moment split by player gender, the plain
 * line's follow: they are what a split replaced, and no page shows that line to restore them from.
 * Not its live one, or a side whose split was undone would open as the plain line.
 */
export async function questTextHistory(
  lineId: string,
  variant: number,
  lang: Lang,
): Promise<QuestTextVersion[]> {
  const game = await gameOf(lang);
  lineId = baseLineId(lineId);
  const rows = await query<Row>(
    `select ${COLUMNS} from ${tableOf(game, "quest_line")}
      where ("lineId" = $1 or ("lineId" = $4 and not "isCurrent")) and "variant" = $2 and "lang" = $3
      order by "lineId" = $1 desc, "version" desc`,
    [lineId, variant, lang, momentOf(lineId)],
  );
  return rows.map(toVersion);
}

/**
 * Save a line's text as a new live version.
 *
 * `expectedVersion` is optimistic concurrency, as for a page: two translators on one line
 * would otherwise overwrite each other, and a 409 is what the second one can act on.
 *
 * THE TEXT DECIDES THE LINES, as it does on import and accept: a text that branches on the
 * player's gender (`$G`) is written to the moment's `:m` and `:f` lines, and a plain line given
 * one is split in two, the plain line no longer current. A side of a moment already split is
 * edited alone while the text has no `$G`, since an imported side holds its own branch, already
 * resolved. Putting a plain version back undoes a split (restoreQuestText).
 */
export async function saveQuestText(args: {
  lineId: string;
  variant: number;
  lang: Lang;
  text: string;
  note?: string | null;
  editedBy: string;
  expectedVersion?: number | null;
  /** The contribution the text came from, for a correction accepted from the game. */
  contribution?: number;
  audit?: ApiAudit;
}): Promise<QuestTextVersion & { wrote: boolean; lines: string[] }> {
  refuseEnglish(args.lang);
  args = { ...args, lineId: baseLineId(args.lineId) };
  const text = args.text.trim();
  if (!text) throw new Error("the text cannot be empty");
  const moment = momentOf(args.lineId);
  const game = await gameOf(args.lang);

  return withTextTeam(args.lang, async (client, team) => {
    // Every current row of the moment in this language, so a split can retire the others.
    const { rows: momentRows } = await client.query<Structure>(
      `select ${COLUMNS}, ${STRUCTURE} from ${tableOf(game, "quest_line")}
        where ${answersQuestMomentSql(`"lineId"`, "$1")} and "variant" = $2 and "lang" = $3 and "isCurrent"
        for update`,
      [moment, args.variant, args.lang],
    );
    const current = momentRows.find((row) => row.lineId === args.lineId);

    const { rows: englishRows } = await client.query<Structure>(
      `select ${COLUMNS}, ${STRUCTURE} from ${tableOf(game, "quest_line")}
        where "lineId" = $1 and "variant" = $2 and "lang" = $3 and "isCurrent"`,
      [args.lineId, args.variant, BASE_LANG],
    );
    // Structure from the row being replaced, or from the English one for a first translation.
    // A line only this language has has no English row, but always has a current one.
    const from = current ?? englishRows[0];
    if (!from) throw new QuestTextMissing(`${args.lineId} is not a line the corpus has`);

    if (
      current &&
      args.expectedVersion !== undefined &&
      args.expectedVersion !== null &&
      args.expectedVersion !== current.version
    ) {
      throw new QuestTextConflict(
        `this line moved to v${current.version} while you were editing it`,
      );
    }

    const split = momentRows.some((row) => row.playerGender !== null);
    const plainFile = from.playerGender ? from.fileName.slice(2) : from.fileName;
    const gendered = branchesOnPlayerGender(text);
    const targets =
      split && from.playerGender && !gendered
        ? [{ lineId: from.lineId, fileName: from.fileName, playerGender: from.playerGender }]
        : playerGenderForms(moment, plainFile, gendered);
    const written = targets.map((target) => target.lineId);
    // The plain line a split replaces.
    const retired = momentRows
      .filter((row) => (row.playerGender !== null) !== (targets[0].playerGender !== null))
      .map((row) => row.lineId);

    const fromClient = args.contribution !== undefined;
    // A save that changes nothing must not spend a version number.
    if (
      !retired.length &&
      targets.every((target) =>
        momentRows.some(
          (row) => row.lineId === target.lineId && row.text === text && (!fromClient || row.localeText === text),
        ),
      )
    ) {
      return { ...toVersion(momentRows.find((row) => row.lineId === written[0])!), wrote: false, lines: written };
    }

    assertOriginal(text, args.lang, {
      game: await gameTextsOf(client, game, moment, args.variant, args.lang),
      of: game,
      sent: fromClient,
    });

    await client.query(
      `update ${tableOf(game, "quest_line")} set "isCurrent" = false
        where "lineId" = any($1::text[]) and "variant" = $2 and "lang" = $3 and "isCurrent"`,
      [[...written, ...retired], args.variant, args.lang],
    );

    let saved: Row | undefined;
    for (const target of targets) {
      const own = momentRows.find((row) => row.lineId === target.lineId);
      const { rows: maxRows } = await client.query<{ version: string }>(
        `select coalesce(max("version"), 0) as "version" from ${tableOf(game, "quest_line")}
          where "lineId" = $1 and "variant" = $2 and "lang" = $3`,
        [target.lineId, args.variant, args.lang],
      );
      const version = Number(maxRows[0].version) + 1;
      // Whether the line can be voiced is decided from the text now being written, by the
      // same rules the English uses: a stray bracket or a token this language has no word for
      // would be read aloud. Its $N does have one (player-words.ts), in the form the line's
      // player gender takes.
      const skipReason = skipReasonFor(text, args.lang, target.playerGender, game);
      const source = own ?? from;
      // localeText from the language's own row only, since the English has none.
      const { rows: inserted } = await client.query<Row>(
        `insert into ${tableOf(game, "quest_line")}
           ("lineId", "variant", "lang", "version", "isCurrent", "origin", "source", "questId",
            "questTitle", "playerGender", "fileName", "text", "originalText", "localeText",
            "generatable", "skipReason", "editedBy", "note")
         values ($1, $2, $3, $4, true, 'edited', $5, $6, null, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         returning ${COLUMNS}`,
        [
          target.lineId,
          args.variant,
          args.lang,
          version,
          source.source,
          source.questId,
          target.playerGender,
          target.fileName,
          text,
          source.originalText,
          fromClient ? text : ((own ?? current)?.localeText ?? null),
          skipReason === null,
          skipReason,
          args.editedBy,
          args.note?.trim() || null,
        ],
      );
      saved ??= inserted[0];
      await recordActivity(
        {
          team,
          kind: "text.edited",
          lang: args.lang,
          actorId: args.editedBy,
          source: "quests",
          subject: target.lineId,
          lineId: target.lineId,
          detail: {
            version,
            text,
            note: args.note?.trim() || null,
            variant: args.variant,
            ...(retired.length ? { replaces: retired } : {}),
            ...(args.contribution ? { contribution: args.contribution } : {}),
            ...auditDetail(args.audit, own?.version ?? null),
          },
        },
        client,
      );
    }

    return { ...toVersion(saved!), wrote: true, lines: written };
  });
}

/**
 * Put an earlier version back, by moving the live flag. No new row: see restoreBookText.
 *
 * `by` is who asked, for the activity log: moving the flag writes nothing that names them,
 * so the log is the only record of who put an old text back.
 */
export async function restoreQuestText(
  lineId: string,
  variant: number,
  lang: Lang,
  version: number,
  by: string | null,
): Promise<QuestTextVersion> {
  refuseEnglish(lang);
  lineId = baseLineId(lineId);
  const game = await gameOf(lang);
  return withTextTeam(lang, async (client, team) => {
    const { rows } = await client.query<Row>(
      `select ${COLUMNS} from ${tableOf(game, "quest_line")}
        where "lineId" = $1 and "variant" = $2 and "lang" = $3 and "version" = $4 for update`,
      [lineId, variant, lang, version],
    );
    if (!rows[0]) throw new QuestTextMissing(`${lineId} has no version ${version} in ${lang}`);
    // A moment is one plain line or two gendered ones, never both. Putting a plain version back
    // undoes a split; one side alone cannot undo a merge, so that asks for the $G instead.
    const moment = momentOf(lineId);
    assertOriginal(rows[0].text, lang, { game: await gameTextsOf(client, game, moment, variant, lang), of: game });
    const { rows: others } = await client.query<{ lineId: string }>(
      `select "lineId" from ${tableOf(game, "quest_line")}
        where ${answersQuestMomentSql(`"lineId"`, "$1")} and "lineId" <> $2
          and "variant" = $3 and "lang" = $4 and "isCurrent"`,
      [moment, lineId, variant, lang],
    );
    if (lineId !== moment && others.some((row) => row.lineId === moment)) {
      throw new QuestTextConflict("this line is one for every player now: write its $G again to split it");
    }
    const { rows: was } = await client.query<{ version: number }>(
      `update ${tableOf(game, "quest_line")} set "isCurrent" = false
        where "lineId" = any($1::text[]) and "variant" = $2 and "lang" = $3 and "isCurrent"
        returning "version"`,
      [lineId === moment ? [lineId, ...others.map((row) => row.lineId)] : [lineId], variant, lang],
    );
    const { rows: restored } = await client.query<Row>(
      `update ${tableOf(game, "quest_line")} set "isCurrent" = true
        where "lineId" = $1 and "variant" = $2 and "lang" = $3 and "version" = $4
       returning ${COLUMNS}`,
      [lineId, variant, lang, version],
    );
    await recordActivity(
      {
        team,
        kind: "text.restored",
        lang,
        actorId: by,
        source: "quests",
        subject: lineId,
        lineId,
        detail: { version, from: was[0]?.version ?? null },
      },
      client,
    );
    return toVersion(restored[0]);
  });
}

/** Takes a first translation back, so the line reads as untranslated again. */
export async function retireQuestText(
  lineId: string,
  variant: number,
  lang: Lang,
  version: number,
  by: string | null,
): Promise<void> {
  refuseEnglish(lang);
  const game = await gameOf(lang);
  return withTextTeam(lang, async (client, team) => {
    const { rowCount } = await client.query(
      `update ${tableOf(game, "quest_line")} set "isCurrent" = false
        where "lineId" = $1 and "variant" = $2 and "lang" = $3 and "version" = $4 and "isCurrent"`,
      [lineId, variant, lang, version],
    );
    if (!rowCount) throw new QuestTextConflict(`${lineId} v${version} is not the current text`);
    await recordActivity(
      { team, kind: "text.retired", lang, actorId: by, source: "quests", subject: lineId, lineId, detail: { version } },
      client,
    );
  });
}
