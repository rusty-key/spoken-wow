import { isAdmin } from "@/lib/permissions";
import type { Source } from "@/lib/sections";

/** Whether each flagged feature is released. Until it is, only a site admin sees it. */
const RELEASED = {
  barks: false,
  stories: false,
};

export type Feature = keyof typeof RELEASED;

export function seesFeature(role: string | null | undefined, feature: Feature): boolean {
  return RELEASED[feature] || isAdmin(role);
}

/** Whether anybody may hear a section's takes, so that a shared cache may keep them. */
export function sourceReleased(source: Source): boolean {
  return source !== "stories" || seesFeature(null, "stories");
}
