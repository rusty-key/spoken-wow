/** Keys and lookup for voice effects, free of server imports so the editor can check as it types. */

export type EffectsMap = Record<string, string>;

const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function effectKeyProblem(key: string): string | null {
  return KEY.test(key) ? null : `"${key}" is not a race, race-gender or voice slot (lowercase words joined by "-")`;
}

/**
 * The settings for `slot`: its own key, else the nearest shorter one (scourge-female-warrior,
 * then scourge-female, then scourge). One flavor can then differ from its race without listing
 * every other flavor.
 */
export function effectFor(effects: EffectsMap, slot: string): { key: string; effects: string } | null {
  const parts = slot.split("-");
  for (let n = parts.length; n > 0; n--) {
    const key = parts.slice(0, n).join("-");
    if (Object.hasOwn(effects, key)) return { key, effects: effects[key] };
  }
  return null;
}
