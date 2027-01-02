/**
 * Word boundaries shared by every matcher for a pronunciation lexicon grapheme.
 *
 * Chinese and Japanese write without spaces between words, and Korean glues particles onto
 * a name. Treating Han, Hiragana, Katakana or Hangul as ordinary \p{L} in a boundary makes
 * a name inside continuous CJK text look like a substring of a longer word, so the rule never
 * fires. CJK letters therefore count as a boundary on either side; other letters and digits
 * still continue a word, keeping "Caer" out of "Caern" and "Thrall" out of "Thralling".
 */
const CJK = String.raw`\p{sc=Han}\p{sc=Hangul}\p{sc=Hiragana}\p{sc=Katakana}`;
const CJK_CHAR = new RegExp(`^[${CJK}]$`, "u");

const LEFT = String.raw`(?:(?<=[${CJK}])|(?<![\p{L}\p{N}'’]))`;
const RIGHT = String.raw`(?:(?=[${CJK}])|(?![\p{L}\p{N}]|['’](?!s(?![\p{L}\p{N}]))\p{L}))`;

/**
 * The regex fragments that fence one grapheme.
 *
 * An edge written in a CJK script needs no boundary: a neighbouring CJK character may be the
 * next word rather than continuation of this one. The other edge keeps the word rule,
 * including a possessive at the end ("Thrall's") and an apostrophe inside a name
 * ("Kel'Thuzad").
 */
export function graphemeBoundary(grapheme: string): { left: string; right: string } {
  const chars = Array.from(grapheme);
  return {
    left: CJK_CHAR.test(chars[0] ?? "") ? "" : LEFT,
    right: CJK_CHAR.test(chars[chars.length - 1] ?? "") ? "" : RIGHT,
  };
}
