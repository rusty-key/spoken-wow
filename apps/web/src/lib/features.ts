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

/** The flag a section is behind, null for a released one: a flag has its section's name. */
export function featureOf(section: string): Feature | null {
  return Object.hasOwn(RELEASED, section) ? (section as Feature) : null;
}

export function seesSection(role: string | null | undefined, section: string): boolean {
  const feature = featureOf(section);
  return feature === null || seesFeature(role, feature);
}

/** Whether anybody may hear a section's takes, so that a shared cache may keep them. */
export function sourceReleased(source: Source): boolean {
  return seesSection(null, source);
}
