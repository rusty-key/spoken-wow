/**
 * Which language a cache's rows are written in. Nothing in DBCache.bin names it, and the rows are
 * not compared with stored ones, which may be filed under the wrong language themselves.
 *
 * The upload page is a client component and imports this, so it stays free of server code.
 */
import { detectAll } from "tinyld/light";

import { BUILTIN, elevenLabsCode, langTag, type Lang } from "@/lib/lang";

import type { CachedBroadcastText } from "./cache";

type Words = Pick<CachedBroadcastText, "text" | "text1">;

export const CLIENT_LOCALES = BUILTIN.filter((locale) => locale.client);
const CLIENT_LANGUAGES = [...new Set<string>(CLIENT_LOCALES.map((locale) => locale.provider))];

// Below this, greetings like "¿Necesitas algo?" read as a neighbouring language. Much higher
// drops plain Spanish and English, which score low even when read right.
const MIN_CONFIDENCE = 0.1;
// Fewer rows than this can agree on a wrong language: a line naming "Caer Darrow" reads as
// English in French.
const SURE_AT = 3;
// Enough to be certain, and it keeps a full cache from holding up the server.
const MAX_READ = 500;
// The detector slows with length: crafted rows at the size limit would hold a worker for ten seconds.
const MAX_CHARS = 500;

/**
 * The client's $n and $gmale:female; tokens and |c colour codes, which are not words. Neither
 * long form may run past another opening: a row of unclosed ones would take quadratic time.
 */
const MARKUP = /\$g[^;$]*;|\$[a-z]|\|c[0-9a-f]{8}|\|r|<[^<>]*>/gi;

/** `language` is an ISO 639-1 code. Unsure means the player should be asked, not refused. */
export type OtherLanguage = { language: string; sure: boolean };

/**
 * The language most of these rows are in, or null when none has most of those that can be read
 * with any confidence.
 *
 * Each row counts once: a client in another language holds some English rows nobody translated,
 * and one long one would outweigh the rest of the text.
 */
function readMainLanguage(rows: Words[]): OtherLanguage | null {
  const votes = new Map<string, number>();
  let read = 0;
  // Spread over the whole cache, which may hold two languages one after the other.
  const step = Math.max(1, rows.length / MAX_READ);
  for (let at = 0; at < rows.length; at += step) {
    const { text, text1 } = rows[Math.floor(at)];
    const [best] = detectAll(`${text} ${text1}`.replace(MARKUP, " ").slice(0, MAX_CHARS), { only: CLIENT_LANGUAGES });
    if (!best || best.accuracy < MIN_CONFIDENCE) continue;
    read += 1;
    votes.set(best.lang, (votes.get(best.lang) ?? 0) + 1);
  }
  const [top] = [...votes].sort((a, b) => b[1] - a[1]);
  if (!top || top[1] * 2 <= read) return null;
  return { language: top[0], sure: top[1] >= SURE_AT };
}

// The page asks about the same rows several times a drop, and again on every change of the
// dropdown; reading a full cache each time would freeze it.
const mainLanguages = new WeakMap<Words[], OtherLanguage | null>();

function mainLanguage(rows: Words[]): OtherLanguage | null {
  let main = mainLanguages.get(rows);
  if (main === undefined) {
    main = readMainLanguage(rows);
    mainLanguages.set(rows, main);
  }
  return main;
}

/**
 * The language these rows are in when it is not `lang`'s. Regional pairs (esES and esMX, zhCN
 * and zhTW) share a code and are not told apart.
 */
export function otherLanguage(lang: Lang, rows: Words[]): OtherLanguage | null {
  const main = mainLanguage(rows);
  return main?.language === elevenLabsCode(lang) ? null : main;
}

/** The client language these rows are surely in. Null for Spanish and Chinese, which have two each. */
export function detectedLocale(rows: Words[]): Lang | null {
  const main = mainLanguage(rows);
  if (!main?.sure) return null;
  const locales = CLIENT_LOCALES.filter((locale) => locale.provider === main.language);
  return locales.length === 1 ? locales[0].code : null;
}

export function languageName(code: string, reader: Lang): string {
  return new Intl.DisplayNames([langTag(reader)], { type: "language" }).of(code) ?? code;
}
