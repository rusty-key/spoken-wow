import { isGame, type Game } from "@/lib/game";
import { clientLang, type Lang } from "@/lib/lang";

import { isBroadcastRow, recordSharedCache, type BroadcastRow } from "./store";

type SharedRow = BroadcastRow & { game: Game; lang: Lang; build: number };

function isSharedRow(value: unknown): value is SharedRow {
  if (!isBroadcastRow(value)) return false;
  const row = value as BroadcastRow & { game?: unknown; lang?: unknown; build?: unknown };
  return isGame(row.game) && typeof row.lang === "string" && clientLang(row.lang) === row.lang &&
    typeof row.build === "number" && Number.isSafeInteger(row.build) && row.build > 0;
}

export async function acceptSharedCaches(installId: string, raw: unknown[]) {
  const groups = new Map<string, { game: Game; lang: Lang; rows: Map<number, SharedRow> }>();
  for (const row of raw) {
    if (!isSharedRow(row)) continue;
    const { game, lang, id, build } = row;
    const key = `${game}:${lang}`;
    let group = groups.get(key);
    if (!group) {
      group = { game, lang, rows: new Map() };
      groups.set(key, group);
    }
    if (build >= (group.rows.get(id)?.build ?? 0)) group.rows.set(id, row);
  }
  let accepted = 0;
  const changed: { game: Game; lang: Lang; ids: number[] }[] = [];
  for (const { game, lang, rows } of groups.values()) {
    const texts = [...rows.values()];
    // Not checked against English: a share holds only the rows new since the last, and two
    // untranslated rows among three would refuse the third.
    const ids = await recordSharedCache(game, lang, installId, texts);
    if (ids.length) changed.push({ game, lang, ids });
    accepted += texts.length;
  }
  return { accepted, changed };
}
