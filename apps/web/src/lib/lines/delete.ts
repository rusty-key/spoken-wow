/**
 * Deleting a line's text in one language. Takes, recordings and reports stay, so a deleted line's
 * audio history can still be read. A line the game extract wrote comes back on the next import.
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
import { forgetIgnores } from "@/lib/quests/ignores";
import { forgetOverrides } from "@/lib/quests/overrides";
import { lockLine } from "@/lib/quests/speakers";
import type { LineSource } from "@/lib/sections";
import { tableOf, teamGameSql } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";
import { forgetTextOverrides } from "@/lib/text-overrides/store";

const OF_GAME = teamGameSql(`"teamId"`);

export type DeletedLine = { lineId: string; versions: number };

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
    const versions = await DELETERS[args.source](game, client, lineId, args.lang);
    if (versions === 0) return null;
    if (args.source !== "quests") {
      await client.query(`delete from "text_override" where "source" = $1 and "lineId" = $2 and "lang" = $3 and ${OF_GAME} = $4`, [
        args.source,
        lineId,
        args.lang,
        game,
      ]);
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
    return { lineId, versions };
  });
  // The memos would serve the deleted ignore and overrides to the admin's next search.
  if (!deleted) return null;
  if (args.source === "quests") {
    forgetIgnores();
    forgetOverrides(args.lang);
  } else {
    forgetTextOverrides(args.source);
  }
  return deleted;
}

type Deleter = (game: Game, client: PoolClient, lineId: string, lang: Lang) => Promise<number>;

const DELETERS: Record<LineSource, Deleter> = {
  async quests(game, client, lineId, lang) {
    // So an accept cannot add a speaker to a line that is going.
    await lockLine(client, lineId);
    const { rowCount } = await client.query(`delete from ${tableOf(game, "quest_line")} where "lineId" = $1 and "lang" = $2`, [
      lineId,
      lang,
    ]);
    if (!rowCount) return 0;
    const { rows } = await client.query(`select 1 from ${tableOf(game, "quest_line")} where "lineId" = $1 limit 1`, [lineId]);
    const lastLanguage = rows.length === 0;
    // Other languages take their speakers from English's, so those go only with the last one.
    await client.query(
      `delete from ${tableOf(game, "quest_line_speaker")} where "lineId" = $1 and ("lang" = $2 and $2 <> $3 or $4)`,
      [lineId, lang, BASE_LANG, lastLanguage],
    );
    await client.query(`delete from "line_ignore" where "lineId" = $1 and "lang" = $2 and ${OF_GAME} = $3`, [lineId, lang, game]);
    // An override made on a voice's row is stored under that row's id.
    await client.query(
      `delete from "line_override" where split_part("lineId", '~', 1) = $1 and "lang" = $2 and ${OF_GAME} = $3`,
      [lineId, lang, game],
    );
    // Gossip's broadcast links and merges hold in every language, so they go with its last one.
    if (lastLanguage) {
      await client.query(`delete from ${tableOf(game, "gossip_broadcast")} where "lineId" = $1`, [lineId]);
      await client.query(`delete from ${tableOf(game, "gossip_merge")} where "lineId" = $1`, [lineId]);
    }
    return rowCount;
  },

  async readables(game, client, lineId, lang) {
    await lockReadables(client);
    const { rowCount } = await client.query(`delete from ${tableOf(game, "book_line")} where "lineId" = $1 and "lang" = $2`, [
      lineId,
      lang,
    ]);
    if (!rowCount) return 0;
    // A page with no text in any language is an empty slot in its book. One another page folded
    // into stays, as that page's alias points at it.
    await client.query(
      `delete from ${tableOf(game, "book_page")} p
        where p."lineId" = $1
          and not exists (select 1 from ${tableOf(game, "book_line")} l where l."lineId" = p."lineId")
          and not exists (select 1 from ${tableOf(game, "book_page")} a where a."aliasOf" = p."lineId")`,
      [lineId],
    );
    return rowCount;
  },

  async places(game, client, lineId, lang) {
    const { rowCount } = await client.query(`delete from ${tableOf(game, "lore_line")} where "lineId" = $1 and "lang" = $2`, [
      lineId,
      lang,
    ]);
    return rowCount ?? 0;
  },

  async bosses(game, client, lineId, lang) {
    const boss = parseBossLineId(lineId);
    if (!boss) return 0;
    // The boss stays listed, with no story in the language, as one never written is.
    const { rowCount } = await client.query(
      `delete from ${tableOf(game, "boss_line")} l using ${tableOf(game, "boss")} b
        where b."id" = l."bossId" and b."map" = $1 and b."key" = $2 and l."lang" = $3`,
      [boss.map, boss.key, lang],
    );
    return rowCount ?? 0;
  },
};
