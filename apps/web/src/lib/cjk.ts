/**
 * The letters of the scripts that leave out spaces between words or join endings to them, for
 * inside a regex character class. The pattern needs the `u` flag.
 */
export const CJK_CHARS = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}`;
