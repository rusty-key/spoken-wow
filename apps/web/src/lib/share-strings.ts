/**
 * Makes equal strings in `rows` one string, in place, one level of nested object deep. pg gives
 * every row its own copies, and a corpus row per speaker repeats its line's text, file and quest
 * title for each NPC who says it: sharing them halves a language's quests catalogue.
 */
export function shareStrings<T extends object>(rows: T[]): T[] {
  const seen = new Map<string, string>();
  const shareFields = (fields: Record<string, unknown>, nested: boolean) => {
    for (const key of Object.keys(fields)) {
      const value = fields[key];
      if (typeof value === "string") {
        const first = seen.get(value);
        if (first === undefined) seen.set(value, value);
        else fields[key] = first;
      } else if (nested && value && typeof value === "object" && !Array.isArray(value)) {
        shareFields(value as Record<string, unknown>, false);
      }
    }
  };
  for (const row of rows) shareFields(row as Record<string, unknown>, true);
  return rows;
}
