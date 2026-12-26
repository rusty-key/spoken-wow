// The boss tables' rows, shaped for the three renderers. Retired bosses never reach a file.

import { LOCALES } from "../../../lib/dungeons.mjs";

const live = (bosses) => bosses.filter((b) => !b.retired);

/**
 * `bosses` as readBosses gives them, `names` as readNames('boss'): render()'s input. A locale's
 * name is passed only where the boss has one; render drops those equal to English.
 */
export function bossesForExport(bosses, names) {
  const maps = {};
  const byLocale = Object.fromEntries(LOCALES.map((locale) => [locale, {}]));
  for (const b of live(bosses)) {
    const langs = names.get(String(b.id)); // entity_name keys entities as text
    const name = langs?.get("enUS");
    if (!name) throw new Error(`boss ${b.id} (${b.key}) has no English name`);
    (maps[b.map] ??= []).push({ id: b.id, ids: b.encounterIds, key: b.key, name });
    for (const locale of LOCALES) if (langs.has(locale)) byLocale[locale][b.id] = langs.get(locale);
  }
  return { maps, names: byLocale };
}

/** renderCreatures's rows. */
export function creaturesForExport(bosses) {
  return live(bosses).map((b) => ({ map: b.map, key: b.key, creature: b.creatureId, display: b.displayId }));
}

/**
 * renderStories's input, { map: { key: story } }: a string where the boss has only English, else
 * { 1: English, [locale]: text } with every language that has a current row, English or not.
 */
export function storiesForExport(bosses, stories) {
  const out = {};
  for (const b of live(bosses)) {
    const langs = stories.get(b.id);
    if (!langs || langs.size === 0) continue;
    const en = langs.get("enUS")?.text;
    const others = LOCALES.filter((locale) => langs.has(locale));
    const entry = others.length === 0 ? en : {};
    if (others.length > 0) {
      if (en !== undefined) entry[1] = en;
      for (const locale of others) entry[locale] = langs.get(locale).text;
    }
    if (entry === undefined) continue;
    (out[b.map] ??= {})[b.key] = entry;
  }
  return out;
}

/** Each boss's story in `lang` alone, in English where it has none: Spoken reads a pack's stories only
 * where the player reads `lang`, so any other language would ship unread. */
function storiesIn(stories, lang) {
  const out = new Map();
  for (const [id, langs] of stories) {
    const code = langs.has(lang) ? lang : "enUS";
    if (langs.has(code)) out.set(id, new Map([[code, langs.get(code)]]));
  }
  return out;
}

/**
 * A voice pack's content: every live boss, shaped as the export shapes it. A boss with no English name
 * is left out, in `skipped` ("map\tkey"), rather than thrown on: one unfinished boss would stop every
 * language's pack from building.
 */
export function packContent(bosses, names, stories, lang) {
  const named = [];
  const skipped = [];
  for (const b of live(bosses)) {
    if (names.get(String(b.id))?.get("enUS")) named.push(b);
    else skipped.push(`${b.map}\t${b.key}`);
  }
  return {
    ...bossesForExport(named, names),
    creatures: creaturesForExport(named),
    stories: storiesForExport(named, storiesIn(stories, lang)),
    skipped,
  };
}
