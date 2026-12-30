import { isAdmin } from "@/lib/permissions";

/** Whether each flagged feature is released. Until it is, only a site admin sees it. */
const RELEASED = {
  barks: false,
  stories: false,
};

export type Feature = keyof typeof RELEASED;

export function seesFeature(role: string | null | undefined, feature: Feature): boolean {
  return RELEASED[feature] || isAdmin(role);
}
