/**
 * A directed line's text, read on both sides: the page draws its tags apart from its words, and the
 * server refuses a line whose words are not the take's.
 */

const TAG = /\[[^\]]*\]/g;

/** The words a line speaks: tags out, case and punctuation ignored, so a dash or capitals for stress still match. */
export function spokenWords(text: string): string[] {
  // Models and keyboards swap ' and ’ freely; neither is a changed word.
  return text
    .replace(TAG, " ")
    .replace(/[’ʼ]/g, "'")
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .map((word) => word.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

/** A directed line must say the take's words: anything else is another line, not the same one directed. */
export const sameWords = (a: string, b: string): boolean => spokenWords(a).join(" ") === spokenWords(b).join(" ");

export type DirectionPart = { tag: string } | { words: string };

export function directionParts(text: string): DirectionPart[] {
  const parts: DirectionPart[] = [];
  let at = 0;
  for (const match of text.matchAll(TAG)) {
    if (match.index > at) parts.push({ words: text.slice(at, match.index) });
    parts.push({ tag: match[0] });
    at = match.index + match[0].length;
  }
  if (at < text.length) parts.push({ words: text.slice(at) });
  return parts;
}
