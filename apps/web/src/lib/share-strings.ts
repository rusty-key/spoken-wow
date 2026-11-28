/**
 * Makes equal strings in `rows` one string, in place, one level of nested object deep. pg gives
 * every row its own copies, and a corpus row per speaker repeats its line's text, file and quest
 * title for each NPC who says it: sharing them halves a language's quests catalogue.
 */
export function shareStrings<T extends object>(rows: T[]): T[] {
  const seen = new Map<string, string>();
  const share = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    const first = seen.get(value);
    if (first !== undefined) return first;
    seen.set(value, value);
    return value;
  };
  for (const row of rows) {
    const fields = row as Record<string, unknown>;
    for (const key of Object.keys(fields)) {
      const value = fields[key];
      if (value && typeof value === "object" && !Array.isArray(value)) {
        const nested = value as Record<string, unknown>;
        for (const inner of Object.keys(nested)) nested[inner] = share(nested[inner]);
      } else {
        fields[key] = share(value);
      }
    }
  }
  return rows;
}
