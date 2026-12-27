/** Keys for voice effects, free of server imports so the editor can check as it types. */

export type EffectsMap = Record<string, string>;

const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function effectKeyProblem(key: string): string | null {
  return KEY.test(key) ? null : `"${key}" is not a race, race-gender or voice slot (lowercase words joined by "-")`;
}
