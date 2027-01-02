/**
 * Chinese and Japanese write without spaces between words, and Korean glues particles onto a
 * name. Counted as ordinary letters, the characters around a name inside such text make it look
 * like part of a longer word, and its entry never matches.
 */
const CJK = String.raw`[\p{sc=Han}\p{sc=Hangul}\p{sc=Hiragana}\p{sc=Katakana}]`;
const CJK_START = new RegExp(`^${CJK}`, "u");
const CJK_END = new RegExp(`${CJK}$`, "u");

/**
 * The regex source matching one lexicon grapheme, for a pattern with the `u` flag.
 *
 * `before` and `after` are the caller's own word boundary, as lookarounds. They apply only where
 * a Latin edge of the name meets something other than a CJK character.
 */
export function boundedGrapheme(grapheme: string, before: string, after: string): string {
  const escaped = grapheme.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const left = CJK_START.test(grapheme) ? "" : `(?:(?<=${CJK})|${before})`;
  const right = CJK_END.test(grapheme) ? "" : `(?:(?=${CJK})|${after})`;
  return `${left}${escaped}${right}`;
}
