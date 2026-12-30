/** Who works on campfire stories. Browser-safe, for the tab and the team page as for the routes. */
import { seesFeature } from "@/lib/features";
import type { Lang } from "@/lib/lang";
import { can, type Viewer } from "@/lib/permissions";

/**
 * Whether somebody reads and writes the stories: a site admin, whoever holds `stories`, and once
 * the section is released the language's text maintainers. Voicing them takes `regenerate` as well.
 */
export function mayWorkOnStories(viewer: Viewer | null, lang: Lang): boolean {
  return can(viewer, "stories", lang) || (seesFeature(null, "stories") && can(viewer, "text", lang));
}
