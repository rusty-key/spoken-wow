import "server-only";

import { seesSection } from "@/lib/features";
import type { Lang } from "@/lib/lang";
import type { Viewer } from "@/lib/permissions";
import { gameOf } from "@/lib/teams/store";

import { sectionsOf, type ReleaseSection } from "./sections";

/**
 * The sections an admin of `lang` may release. One not released yet is only for site
 * admins, and the stories are no exception: whoever writes them may not ship them to players.
 */
export async function releasableSections(viewer: Viewer | null, lang: Lang): Promise<ReleaseSection[]> {
  return sectionsOf(lang, await gameOf(lang)).filter((section) => seesSection(viewer?.role, section));
}

/** `value` as a section an admin of `lang` may release; null for any other. */
export async function releasableSection(value: unknown, viewer: Viewer | null, lang: Lang): Promise<ReleaseSection | null> {
  return (await releasableSections(viewer, lang)).find((section) => section === value) ?? null;
}
