import "server-only";

import { baseCatalogue, catalogue, gameCatalogue, type BossEntry } from "@/lib/bosses/catalogue";
import { bossIdOf, parseBossLineId, restoreStory, retireStory, saveStory } from "@/lib/bosses/story";
import { query } from "@/lib/db";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";

import { catalogueReads, nameVersionOf, nameVersions } from "./catalogue-page";
import { saveNarratedOverride } from "./narrated-override";
import type { NameTarget, SectionApi, TextItem } from "./types";

function targetOf(entry: BossEntry): NameTarget {
  return { kind: "boss", entityId: String(entry.bossId) };
}

async function itemsOf(lang: Lang, entries: BossEntry[]): Promise<TextItem[]> {
  const game = await gameOf(lang);
  const [versions, names, english] = await Promise.all([
    query<{ bossId: number; version: number }>(
      `select "bossId", "version" from ${tableOf(game, "boss_line")} where "lang" = $1 and "isCurrent" and "bossId" = any($2)`,
      [lang, entries.map((e) => e.bossId)],
    ),
    nameVersions(lang, entries.map(targetOf)),
    gameCatalogue(game, BASE_LANG),
  ]);
  const version = new Map(versions.map((row) => [row.bossId, row.version]));
  const englishText = new Map(english.map((e) => [e.id, e.text]));
  return entries.map((entry) => ({
    id: entry.id,
    text: entry.text,
    override: entry.override?.text ?? null,
    version: version.get(entry.bossId) ?? null,
    name: entry.nameMissing ? null : entry.name,
    nameVersion: nameVersionOf(names, targetOf(entry)),
    englishText: englishText.get(entry.id) ?? null,
    englishName: entry.englishName ?? entry.name,
    group: { bossId: entry.bossId, map: entry.map, instanceName: entry.instanceName },
  }));
}

async function versionOf(lang: Lang, id: string): Promise<number | null> {
  const parsed = parseBossLineId(id);
  if (!parsed) return null;
  const game = await gameOf(lang);
  const [row] = await query<{ version: number }>(
    `select l."version" from ${tableOf(game, "boss_line")} l join ${tableOf(game, "boss")} b on b."id" = l."bossId"
      where b."map" = $1 and b."key" = $2 and l."lang" = $3 and l."isCurrent"`,
    [parsed.map, parsed.key, lang],
  );
  return row?.version ?? null;
}

export const bosses: SectionApi = {
  filters: { instance: /^-?\d+$/ },

  ...catalogueReads(catalogue, itemsOf, (e, f) => f.instance === undefined || e.map === Number(f.instance)),

  async saveText({ lang, id, text, note, by, expectedVersion, audit }) {
    const saved = await saveStory({ lang, lineId: id, text: text ?? "", note, editedBy: by, expectedVersion, audit });
    return { version: saved.version, lines: [id], wrote: saved.wrote };
  },

  async saveOverride(args) {
    const entry = (await baseCatalogue(args.lang)).find((e) => e.id === args.id);
    return saveNarratedOverride("bosses", args, entry?.text ?? null, await versionOf(args.lang, args.id));
  },

  async nameTarget(lang, id) {
    const bossId = await bossIdOf(await gameOf(lang), id);
    return bossId === null ? null : { kind: "boss", entityId: String(bossId) };
  },

  version: versionOf,

  restore: (lang, id, _variant, version, by) => restoreStory(id, version, lang, by),

  retire: (lang, id, _variant, version, by) => retireStory(id, version, lang, by),
};
