/**
 * Deleting a line's text in one language. Takes, recordings and reports stay, so a deleted line's
 * audio history can still be read. A line the game extract wrote comes back on the next import.
 * Every row deleted is kept in "deletion", which undo.ts puts back.
 */
import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { parseBossLineId } from "@/lib/bosses/story";
import { lockReadables } from "@/lib/contributions/accept";
import { baseLineId } from "@/lib/contributions/naming";
import { ALL_TEAMS, withTeam } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { type LineSnapshot, recordDeletion, take } from "@/lib/lines/deletion-log";
import { forgetIgnores } from "@/lib/quests/ignores";
import { forgetOverrides } from "@/lib/quests/overrides";
import { lockLine } from "@/lib/quests/speakers";
import type { LineSource } from "@/lib/sections";
import { tableOf, teamGameSql } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";
import { forgetTextOverrides } from "@/lib/text-overrides/store";

const OF_GAME = teamGameSql(`"teamId"`);

export type DeletedLine = { lineId: string; versions: number; undoId: string };

/** Null when the line has no text in the language: nothing was deleted. */
export async function deleteLine(args: {
  source: LineSource;
  lineId: string;
  lang: Lang;
  by: string;
}): Promise<DeletedLine | null> {
  // A voice's row of a quest line names the line by its own id; the text is the line's.
  const lineId = args.source === "quests" ? baseLineId(args.lineId) : args.lineId;
  const game = await gameOf(args.lang);
  // Every team's ignores, overrides and queued jobs of the line go with it, in its game alone: the
  // other game's line of the same id stays.
  const deleted = await withTeam(ALL_TEAMS, async (client) => {
    const gone = await DELETERS[args.source](game, client, lineId, args.lang);
    if (!gone) return null;
    const { versions, snapshot } = gone;
    if (args.source !== "quests") {
      snapshot.text_override = await take(
        client,
        `"text_override"`,
        `where "source" = $1 and "lineId" = $2 and "lang" = $3 and ${OF_GAME} = $4`,
        [args.source, lineId, args.lang, game],
      );
    }
    await client.query(
      `update "regeneration_job" set "state" = 'cancelled', "finishedAt" = now()
        where "source" = $1 and "lang" = $2 and split_part("lineId", '~', 1) = $3 and "state" = 'pending' and ${OF_GAME} = $4`,
      [args.source, args.lang, lineId, game],
    );
    await recordActivity(
      {
        kind: "line.deleted",
        lang: args.lang,
        actorId: args.by,
        source: args.source,
        subject: lineId,
        lineId,
        detail: { versions },
      },
      client,
    );
    const undoId = await recordDeletion(
      client,
      { kind: "line", game, lang: args.lang, source: args.source, subject: lineId, snapshot },
      args.by,
    );
    return { lineId, versions, undoId };
  });
  if (deleted) forgetLine(args.source, args.lang);
  return deleted;
}

/** The memos would serve the ignore and overrides as they were to the admin's next search. */
export function forgetLine(source: LineSource, lang: Lang): void {
  if (source === "quests") {
    forgetIgnores();
    forgetOverrides(lang);
  } else {
    forgetTextOverrides(source);
  }
}

/** Null when the line has no text in the language. */
type Deleter = (
  game: Game,
  client: PoolClient,
  lineId: string,
  lang: Lang,
) => Promise<{ versions: number; snapshot: LineSnapshot } | null>;

const DELETERS: Record<LineSource, Deleter> = {
  async quests(game, client, lineId, lang) {
    // So an accept cannot add a speaker to a line that is going.
    await lockLine(client, lineId);
    const text = await take(client, tableOf(game, "quest_line"), `where "lineId" = $1 and "lang" = $2`, [lineId, lang]);
    if (!text.length) return null;
    const { rows } = await client.query(`select 1 from ${tableOf(game, "quest_line")} where "lineId" = $1 limit 1`, [lineId]);
    const lastLanguage = rows.length === 0;
    const snapshot: LineSnapshot = {
      quest_line: text,
      // Other languages take their speakers from English's, so those go only with the last one.
      quest_line_speaker: await take(
        client,
        tableOf(game, "quest_line_speaker"),
        `where "lineId" = $1 and ("lang" = $2 and $2 <> $3 or $4)`,
        [lineId, lang, BASE_LANG, lastLanguage],
      ),
      line_ignore: await take(client, `"line_ignore"`, `where "lineId" = $1 and "lang" = $2 and ${OF_GAME} = $3`, [
        lineId,
        lang,
        game,
      ]),
      // An override made on a voice's row is stored under that row's id.
      line_override: await take(
        client,
        `"line_override"`,
        `where split_part("lineId", '~', 1) = $1 and "lang" = $2 and ${OF_GAME} = $3`,
        [lineId, lang, game],
      ),
    };
    // Gossip's broadcast links and merges hold in every language, so they go with its last one.
    if (lastLanguage) {
      snapshot.gossip_broadcast = await take(client, tableOf(game, "gossip_broadcast"), `where "lineId" = $1`, [lineId]);
      snapshot.gossip_merge = await take(client, tableOf(game, "gossip_merge"), `where "lineId" = $1`, [lineId]);
    }
    return { versions: text.length, snapshot };
  },

  async readables(game, client, lineId, lang) {
    await lockReadables(client);
    const text = await take(client, tableOf(game, "book_line"), `where "lineId" = $1 and "lang" = $2`, [lineId, lang]);
    if (!text.length) return null;
    // A page with no text in any language is an empty slot in its book. One another page folded
    // into stays, as that page's alias points at it.
    const page = await take(
      client,
      tableOf(game, "book_page"),
      `where "gone"."lineId" = $1
         and not exists (select 1 from ${tableOf(game, "book_line")} l where l."lineId" = "gone"."lineId")
         and not exists (select 1 from ${tableOf(game, "book_page")} a where a."aliasOf" = "gone"."lineId")`,
      [lineId],
    );
    return { versions: text.length, snapshot: { book_page: page, book_line: text } };
  },

  async places(game, client, lineId, lang) {
    const text = await take(client, tableOf(game, "lore_line"), `where "lineId" = $1 and "lang" = $2`, [lineId, lang]);
    return text.length ? { versions: text.length, snapshot: { lore_line: text } } : null;
  },

  async bosses(game, client, lineId, lang) {
    const boss = parseBossLineId(lineId);
    if (!boss) return null;
    // The boss stays listed, with no story in the language, as one never written is.
    const text = await take(
      client,
      tableOf(game, "boss_line"),
      `using ${tableOf(game, "boss")} b
       where b."id" = "gone"."bossId" and b."map" = $1 and b."key" = $2 and "gone"."lang" = $3`,
      [boss.map, boss.key, lang],
    );
    return text.length ? { versions: text.length, snapshot: { boss_line: text } } : null;
  },
};
