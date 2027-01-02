import { CJK_CHARS } from "@/lib/cjk";

const CJK = `[${CJK_CHARS}]`;
const CJK_START = new RegExp(`^${CJK}`, "u");
const CJK_END = new RegExp(`${CJK}$`, "u");

/**
 * The regex source matching one lexicon name, for a pattern with the `u` flag.
 *
 * `before` and `after` are the caller's word boundary, as lookarounds. A CJK character always
 * ends a word: counted as an ordinary letter, it would make every name inside Chinese text look
 * like part of a longer word, and the entry would never match.
 */
export function boundedGrapheme(grapheme: string, before: string, after: string): string {
  const escaped = grapheme.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const left = CJK_START.test(grapheme) ? "" : `(?:(?<=${CJK})|${before})`;
  const right = CJK_END.test(grapheme) ? "" : `(?:(?=${CJK})|${after})`;
  return `${left}${escaped}${right}`;
}
