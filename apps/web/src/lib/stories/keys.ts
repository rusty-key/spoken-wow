/** Which key each line of a saved story gets. Its takes are filed under the key. */
import { kindOf, linePath, textOf, type Problem, type StoryDoc, type StoryDraft, type StoryLine } from "./types";

export type Settled = {
  doc: StoryDoc;
  /** Lines of the current version that are still there. */
  kept: number;
  minted: string[];
  /** Lines of the current version that are gone. */
  removed: number;
};

/**
 * A line sent with its key keeps it, so a reworded line keeps its takes' history. One sent
 * without takes the key of a line of the current version with the same words, one of the same
 * kind first, and any other gets a new one. `known` is every key the story ever had: a key is
 * never given to another line.
 */
export function settleKeys(
  draft: StoryDraft,
  current: StoryDoc | null,
  known: ReadonlySet<string>,
  mint: () => string,
): { ok: true; settled: Settled } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const taken = new Set<string>();

  // Before any match by words, so a line above cannot take the key a line below was sent with.
  draft.parts.forEach((part, p) =>
    part.lines.forEach((line, l) => {
      if (line.id === null) return;
      const path = `${linePath(p, l)}.id`;
      if (!known.has(line.id)) problems.push({ path, message: `this story has no line ${line.id}` });
      else if (taken.has(line.id)) problems.push({ path, message: `${line.id} is used twice` });
      taken.add(line.id);
    }),
  );
  if (problems.length > 0) return { ok: false, problems };

  const currentLines = current?.parts.flatMap((part) => part.lines) ?? [];
  const matched = new Map<StoryDraft["parts"][number]["lines"][number], string>();
  const draftLines = draft.parts.flatMap((part) => part.lines);
  // Every match in kind comes first, or an emote could take the key a said line's clips are under.
  for (const sameKind of [true, false]) {
    for (const line of draftLines) {
      if (line.id !== null || matched.has(line)) continue;
      const from = currentLines.find(
        (old) =>
          !taken.has(old.id) && textOf(old) === textOf(line) && (!sameKind || kindOf(old) === kindOf(line)),
      );
      if (!from) continue;
      taken.add(from.id);
      matched.set(line, from.id);
    }
  }

  const minted: string[] = [];
  const mintNew = () => {
    let key = mint();
    while (known.has(key) || minted.includes(key)) key = mint();
    minted.push(key);
    return key;
  };

  const parts = draft.parts.map((part) => ({
    ...part,
    lines: part.lines.map(
      (line): StoryLine => ({ ...line, id: line.id ?? matched.get(line) ?? mintNew() }),
    ),
  }));

  const now = new Set(parts.flatMap((part) => part.lines.map((line) => line.id)));
  const kept = currentLines.filter((line) => now.has(line.id)).length;
  return {
    ok: true,
    settled: { doc: { ...draft, parts }, kept, minted, removed: currentLines.length - kept },
  };
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function mintKey(): string {
  // 252 is the largest multiple of 36 a byte holds; a byte above it would favour the first letters.
  let key = "";
  while (key.length < 8) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 252) key += ALPHABET[byte % 36];
  }
  return key;
}
