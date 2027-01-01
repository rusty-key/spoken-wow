import "server-only";

import { seesFeature } from "@/lib/features";
import type { Lang } from "@/lib/lang";
import { can, type Viewer } from "@/lib/permissions";
import { gameOf } from "@/lib/teams/store";

import { sectionsOf, type ReleaseSection } from "./sections";

/**
 * The sections an admin of `lang` may release. Until the stories are released, theirs is only for
 * whoever works on them: any other admin would learn of them here, or ship them to players.
 */
export async function releasableSections(viewer: Viewer | null, lang: Lang): Promise<ReleaseSection[]> {
  const sections = sectionsOf(lang, await gameOf(lang));
  return seesFeature(null, "stories") || can(viewer, "stories", lang) ? sections : sections.filter((section) => section !== "stories");
}
