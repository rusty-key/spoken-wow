import type { LineSource } from "@/lib/sections";

export type FolderParts = { section: LineSource; pack: string | null; lang: string; slug: string | null };

// The rule of describeFolder in scripts/lib/packs.mjs, restated: the site's runtime code imports
// nothing from scripts/.
const FOLDER = /^Spoken(Quests|Places|Readables|Bosses)Audio(Alliance|Horde|Shared|Gossip|All)?(?:_([a-z]{2}[A-Z]{2})(?:_([a-z][a-z0-9-]{1,40}))?)?$/;

/** What a pack folder's name says; null for a name no rule makes. No language means English. */
export function describeFolder(folder: string): FolderParts | null {
  const m = FOLDER.exec(folder);
  if (!m) return null;
  const [, section, side, lang, slug] = m;
  if ((section === "Quests") !== Boolean(side)) return null;
  return {
    section: section!.toLowerCase() as LineSource,
    pack: side ? side.toLowerCase() : null,
    lang: lang ?? "enUS",
    slug: slug ?? null,
  };
}
