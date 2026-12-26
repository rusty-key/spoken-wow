import { langName, type Lang } from "@/lib/lang";
import type { ReleaseSection } from "@/lib/releases/sections";
import { fill } from "@/lib/site-text/format";
import type { UiText } from "@/lib/ui-text/en";

/** "Viet craft's Quests in Vietnamese". */
export const packName = (words: UiText, team: string, { section, lang }: { section: ReleaseSection; lang: Lang }) =>
  fill(words.releases.teamSectionInLang, { team, section: words.menu.sectionsNav[section], lang: langName(lang) });
