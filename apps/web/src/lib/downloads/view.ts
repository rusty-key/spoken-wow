import type { PathTotals } from "./store";

export const COUNTS = ["day", "week", "month", "total"] as const;
export type Period = (typeof COUNTS)[number];
export type Counts = Record<Period, number>;

export const SECTIONS = ["quests", "places", "bosses", "readables"] as const;
export type Section = (typeof SECTIONS)[number];
export const QUEST_FOLDERS = ["Alliance", "Horde", "Shared", "Gossip"] as const;
type QuestFolder = (typeof QUEST_FOLDERS)[number];

export type ZipRow = Counts & { path: string; product: string; version: string };
export type LanguageRow = {
  lang: string;
  /** The team's slug, for a team whose packs are not the language's plain ones. */
  team: string | null;
  sections: Record<Section, Counts>;
  questFolders: Partial<Record<QuestFolder, Counts>>;
};

const MANIFEST = /^\/packs\/([^/]+)\/[^/]+\.json$/;
const ZIP = /^\/blobs\/[0-9a-f]{64}$/;
// Zones and Books are the names Places and Readables shipped under before.
const PACK = /^Spoken(Quests|Places|Zones|Bosses|Books|Readables)Audio(Alliance|Horde|Shared|Gossip)?(?:_([a-z]{2}[A-Z]{2})(?:_([a-z0-9-]+))?)?$/;
const SECTION_OF: Record<string, Section> = {
  Quests: "quests",
  Places: "places",
  Zones: "places",
  Bosses: "bosses",
  Books: "readables",
  Readables: "readables",
};

const zero = (): Counts => ({ day: 0, week: 0, month: 0, total: 0 });
const countsOf = (row: Counts): Counts => ({ day: row.day, week: row.week, month: row.month, total: row.total });

function add(into: Counts, from: Counts): void {
  for (const k of COUNTS) into[k] += from[k];
}

/**
 * Spoken's zips, newest version first, and one row per language and team, by language code,
 * with each section's count. An install of Quests fetches every folder of it, so the section
 * counts its busiest folder; the other sections have one folder each.
 */
export function downloadsView(rows: readonly PathTotals[]): { zips: ZipRow[]; languages: LanguageRow[] } {
  const zips: ZipRow[] = [];
  const languages = new Map<string, LanguageRow>();
  for (const row of rows) {
    const manifest = MANIFEST.exec(row.path);
    if (!manifest) {
      if (!ZIP.test(row.path)) continue;
      const [product = "", version = row.path.slice(-64, -52)] = (row.label ?? "").split(" ");
      zips.push({ path: row.path, product, version, ...countsOf(row) });
      continue;
    }
    const pack = PACK.exec(manifest[1]!);
    if (!pack) continue;
    const [, name, folder, lang = "enUS", team = null] = pack as unknown as [string, string, QuestFolder | undefined, string?, string?];
    const key = `${lang}/${team ?? ""}`;
    const language = languages.get(key) ?? {
      lang,
      team,
      sections: Object.fromEntries(SECTIONS.map((s) => [s, zero()])) as Record<Section, Counts>,
      questFolders: {},
    };
    languages.set(key, language);
    const section = SECTION_OF[name!]!;
    if (section !== "quests") {
      add(language.sections[section], row);
      continue;
    }
    // A quests pack from before the folders were split counts as Shared.
    const own = (language.questFolders[folder ?? "Shared"] ??= zero());
    add(own, row);
  }
  for (const language of languages.values()) {
    const folders = Object.values(language.questFolders);
    for (const k of COUNTS) language.sections.quests[k] = Math.max(0, ...folders.map((f) => f[k]));
  }
  zips.sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
  return {
    zips,
    languages: [...languages.values()].sort((a, b) => a.lang.localeCompare(b.lang) || (a.team ?? "").localeCompare(b.team ?? "")),
  };
}
