/**
 * The quests' live takes and which are outdated, kept between searches: neither depends on the
 * filters, and working them out costs ten times the search itself.
 */
import "server-only";

import type { CorpusLine } from "../corpus";
import { query } from "../db";
import type { Lang } from "../lang";
import { memoByTeamLang, memoOn } from "../memo";
import { shareStrings } from "../share-strings";
import { madeByOf, type MadeBy } from "../takes/made-by";
import { liveTakes, type LiveTake } from "../takes/store";
import type { LineOverride } from "./override";
import { staleInputs, staleWith } from "./staleness";

/** Only what a search reads: these stay in memory for every language and team. */
type QuestTake = Pick<
  LiveTake,
  | "file" | "version" | "takes" | "spokenHash" | "provider" | "modelId"
  | "voice" | "narratorVoice" | "voiceId" | "createdAt" | "createdBy"
>;

export type LiveQuestTakes = {
  rows: readonly QuestTake[];
  voiced: Set<string>;
  takes: Map<string, { version: number; takes: number }>;
  /** When each file's live take was generated, epoch ms. */
  generatedAt: Map<string, number>;
};

const takesKey = Symbol.for("spoken.quests-live-takes");

/** Every statement that changes a take moves this (migration 0167). */
async function stamp(lang: Lang): Promise<string | null> {
  const rows = await query<{ stamp: string | null }>(
    `select string_agg("id"::text, ',' order by "id") as "stamp" from "take_change"
      where "source" = 'quests' and "lang" = $1`,
    [lang],
  );
  return rows[0]?.stamp ?? null;
}

export async function liveQuestTakes(lang: Lang): Promise<LiveQuestTakes> {
  // The stamp first: a take landing between the two reads is then read again, never missed.
  return memoByTeamLang(takesKey, lang, await stamp(lang), async () => {
    const rows = shareStrings(
      (await liveTakes("quests", lang)).map(
        ({ file, version, takes, spokenHash, provider, modelId, voice, narratorVoice, voiceId, createdAt, createdBy }) => ({
          file, version, takes, spokenHash, provider, modelId, voice, narratorVoice, voiceId, createdAt, createdBy,
        }),
      ),
    );
    return {
      rows,
      voiced: new Set(rows.map((row) => row.file)),
      takes: new Map(rows.map((row) => [row.file, { version: row.version, takes: row.takes }])),
      generatedAt: new Map(rows.map((row) => [row.file, row.createdAt.getTime()])),
    };
  });
}

const authorsKey = Symbol.for("spoken.quests-live-authors");
const madeByKey = Symbol.for("spoken.quests-live-made-by");

/** file -> who and what made its live take. The names are read each time: a rename moves no take. */
export async function madeByFile(live: LiveQuestTakes): Promise<Map<string, MadeBy>> {
  const ids = memoOn(authorsKey, live, () => [...new Set(live.rows.flatMap((row) => row.createdBy ?? []))]);
  const users = await query<{ id: string; name: string }>(
    `select "id", "name" from "user" where "id" = any($1) order by "id"`,
    [ids],
  );
  const slot = memoOn(madeByKey, live, () => ({}) as { names?: string; map?: Map<string, MadeBy> });
  const names = JSON.stringify(users);
  if (!slot.map || slot.names !== names) {
    const nameOf = new Map(users.map((user) => [user.id, user.name]));
    slot.map = new Map(
      live.rows.map((row) => [
        row.file,
        madeByOf({ ...row, createdByName: (row.createdBy && nameOf.get(row.createdBy)) || null }),
      ]),
    );
    slot.names = names;
  }
  return slot.map;
}

const staleKey = Symbol.for("spoken.quests-stale-takes");

type StaleSlot = { live?: LiveQuestTakes; overrides?: Map<string, LineOverride>; inputs?: string; stale?: Set<string> };

/**
 * The files whose live take is outdated. `overrides` and `index` are compared by identity, so
 * they must be the memoised ones (readOverrides, fileIndexOf), not copies.
 */
export async function staleQuestTakes(
  live: LiveQuestTakes,
  lang: Lang,
  overrides: Map<string, LineOverride>,
  index: Map<string, CorpusLine>,
): Promise<Set<string>> {
  const inputs = await staleInputs(lang);
  const key = JSON.stringify([inputs.raceTags, [...inputs.directions], [...inputs.changes]]);
  // Kept on the index, so a replaced catalogue is not held in memory by the answer it gave.
  const slot = memoOn(staleKey, index, () => ({}) as StaleSlot);
  if (slot.stale && slot.live === live && slot.overrides === overrides && slot.inputs === key) return slot.stale;
  const stale = await staleWith(live.rows, lang, overrides, index, inputs);
  Object.assign(slot, { live, overrides, inputs: key, stale });
  return stale;
}
