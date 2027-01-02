import type { Lang } from "@/lib/lang";
import { describeFolder } from "@/lib/pack-folders";
import type { Source } from "@/lib/sections";

import type { PathTotals } from "./store";

export const COUNTS = ["day", "week", "month", "total"] as const;
export type Period = (typeof COUNTS)[number];
export type Counts = Record<Period, number>;
/** Each period's length, which downloadTotals' sums and the page's "counted since" note share. */
export const PERIOD_HOURS: Record<Period, number> = { day: 24, week: 7 * 24, month: 30 * 24, total: Infinity };

/** The page's columns, in its order. */
export const SECTIONS = ["quests", "places", "bosses", "readables", "stories"] as const satisfies readonly Source[];
type Section = (typeof SECTIONS)[number];
export const QUEST_FOLDERS = ["alliance", "horde", "shared", "gossip"] as const;
type QuestFolder = (typeof QUEST_FOLDERS)[number];

type ZipRow = Counts & { path: string; label: string };
export type LanguageRow = {
  lang: Lang;
  /** The team's slug, for a team whose packs are not the language's plain ones. */
  team: string | null;
  sections: Record<Section, Counts>;
  questFolders: Partial<Record<QuestFolder, Counts>>;
};

const MANIFEST = /^\/packs\/([^/]+)\/[^/]+\.json$/;
const ZIP = /^\/blobs\/[0-9a-f]{64}$/;

// Folders packs shipped under before: Zones and Books, and quests in one folder, counted as Shared.
const currentName = (folder: string) =>
  folder
    .replace(/^SpokenZonesAudio/, "SpokenPlacesAudio")
    .replace(/^SpokenBooksAudio/, "SpokenReadablesAudio")
    .replace(/^SpokenQuestsAudio(?=_|$)/, "SpokenQuestsAudioShared");

const zero = (): Counts => ({ day: 0, week: 0, month: 0, total: 0 });

function add(into: Counts, from: Counts): void {
  for (const k of COUNTS) into[k] += from[k];
}

/**
 * Spoken's zips, newest version first, and one row per language and team with each section's
 * count, busiest in `period` first. An install of Quests fetches every folder of it, so the
 * section counts its busiest folder; the other sections have one folder each.
 */
export function downloadsView(rows: readonly PathTotals[], period: Period): { zips: ZipRow[]; languages: LanguageRow[] } {
  const zips: ZipRow[] = [];
  const languages = new Map<string, LanguageRow>();
  for (const row of rows) {
    const manifest = MANIFEST.exec(row.path);
    if (!manifest) {
      if (ZIP.test(row.path)) zips.push({ ...row, label: row.label ?? row.path.slice(7, 19) });
      continue;
    }
    const parts = describeFolder(currentName(manifest[1]!));
    if (!parts) continue;
    const key = `${parts.lang}/${parts.slug ?? ""}`;
    const language = languages.get(key) ?? {
      lang: parts.lang as Lang,
      team: parts.slug,
      sections: Object.fromEntries(SECTIONS.map((s) => [s, zero()])) as Record<Section, Counts>,
      questFolders: {},
    };
    languages.set(key, language);
    add(parts.section === "quests" ? (language.questFolders[parts.pack as QuestFolder] ??= zero()) : language.sections[parts.section], row);
  }
  for (const language of languages.values()) {
    const folders = Object.values(language.questFolders);
    for (const k of COUNTS) language.sections.quests[k] = Math.max(0, ...folders.map((f) => f[k]));
  }
  zips.sort((a, b) => b.label.localeCompare(a.label, undefined, { numeric: true }));
  return {
    zips,
    languages: [...languages.values()].sort(
      (a, b) =>
        b.sections.quests[period] - a.sections.quests[period] ||
        a.lang.localeCompare(b.lang) ||
        (a.team ?? "").localeCompare(b.team ?? ""),
    ),
  };
}
