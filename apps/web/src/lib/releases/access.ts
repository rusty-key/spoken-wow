import "server-only";

import { sourceReleased } from "@/lib/features";
import type { Lang } from "@/lib/lang";
import type { Viewer } from "@/lib/permissions";
import { seesSectionIn } from "@/lib/stories/access";
import { gameOf } from "@/lib/teams/store";

import { sectionsOf, type ReleaseSection } from "./sections";

/**
 * The sections an admin of `lang` may release. One not released yet is only for whoever sees it
 * elsewhere: any other admin would learn of it here, or ship it to players.
 */
export async function releasableSections(viewer: Viewer | null, lang: Lang): Promise<ReleaseSection[]> {
  return sectionsOf(lang, await gameOf(lang)).filter((section) => sourceReleased(section) || seesSectionIn(viewer, section, lang));
}

/** `value` as a section an admin of `lang` may release; null for any other. */
export async function releasableSection(value: unknown, viewer: Viewer | null, lang: Lang): Promise<ReleaseSection | null> {
  return (await releasableSections(viewer, lang)).find((section) => section === value) ?? null;
}
