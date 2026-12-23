/**
 * The quests' live takes and which are outdated, kept between searches: neither depends on the
 * filters, and working them out costs ten times the search itself.
 */
import "server-only";

import type { CorpusLine } from "../corpus";
import type { Lang } from "../lang";
import { memoByTeamLang, memoOnWith } from "../memo";
import { shareStrings } from "../share-strings";
import { madeByOf, type MadeBy } from "../takes/made-by";
import { liveTakes, takesStamp, type LiveTake } from "../takes/store";
import { namesOf } from "../users/store";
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
  /** User ids. */
  authors: string[];
};

const takesKey = Symbol.for("spoken.quests-live-takes");

export async function liveQuestTakes(lang: Lang): Promise<LiveQuestTakes> {
  // The stamp first: a take landing between the two reads is then read again, never missed.
  return memoByTeamLang(takesKey, lang, await takesStamp("quests", lang), async () => {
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
      authors: [...new Set(rows.flatMap((row) => row.createdBy ?? []))],
    };
  });
}

const madeByKey = Symbol.for("spoken.quests-live-made-by");

/** By file. The names are read each time: a rename moves no take. */
export async function madeByFile(live: LiveQuestTakes): Promise<Map<string, MadeBy>> {
  const names = await namesOf(live.authors);
  return memoOnWith(madeByKey, live, [JSON.stringify([...names].sort())], () =>
    new Map(
      live.rows.map((row) => [
        row.file,
        madeByOf({ ...row, createdByName: (row.createdBy && names.get(row.createdBy)) || null }),
      ]),
    ),
  );
}

const staleKey = Symbol.for("spoken.quests-stale-takes");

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
  return memoOnWith(staleKey, index, [live, overrides, key], () => staleWith(live.rows, lang, overrides, index, inputs));
}
