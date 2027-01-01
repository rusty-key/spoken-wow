/**
 * Which language a cache's rows are written in.
 *
 * Nothing in DBCache.bin names its language, so the player picks it, and a wrong pick files one
 * language's text as another's. The words are the only check, and they are read on their own:
 * rows already stored may themselves be filed under the wrong language.
 *
 * The upload page is a client component and imports this, so it stays free of server code.
 */
import { detectAll } from "tinyld/light";

import { BUILTIN, languageInfo, type Lang } from "@/lib/lang";

import type { CachedBroadcastText } from "./cache";

type Words = Pick<CachedBroadcastText, "text" | "text1">;

const CLIENT_LANGUAGES = [...new Set<string>(BUILTIN.filter((locale) => locale.client).map((locale) => locale.provider))];

// The detector scores its guess from 0 to 1. Below this it takes greetings like "¿Necesitas
// algo?" for a neighbouring language. Much higher drops plain Spanish and English, which
// score low even when it reads them right.
const MIN_CONFIDENCE = 0.1;
// Fewer rows than this can agree on a wrong language: a line naming "Caer Darrow" reads as
// English in French.
const SURE_AT = 3;
// Enough to be certain, and it keeps a full cache from holding up the server.
const MAX_READ = 500;

/** The client's $n and $gmale:female; tokens and |c colour codes, which are not words. */
const MARKUP = /\$g[^;]*;|\$[a-z]|\|c[0-9a-f]{8}|\|r|<[^>]*>/gi;

/** `language` is an ISO 639-1 code. Unsure means the player should be asked, not refused. */
export type OtherLanguage = { language: string; sure: boolean };

/**
 * The language most of these rows are in when it is not `lang`'s. Null when they match, or when
 * no row can be read with any confidence.
 *
 * Regional pairs (esES and esMX, zhCN and zhTW) share a code and are not told apart. Each row
 * counts once: a client in another language holds some English rows nobody translated, and one
 * long one would outweigh the rest of the text.
 */
export function otherLanguage(lang: Lang, rows: Words[]): OtherLanguage | null {
  const votes = new Map<string, number>();
  let read = 0;
  // Spread over the whole cache, which may hold two languages one after the other.
  const step = Math.max(1, rows.length / MAX_READ);
  for (let at = 0; at < rows.length; at += step) {
    const { text, text1 } = rows[Math.floor(at)];
    const [best] = detectAll(`${text} ${text1}`.replace(MARKUP, " "), { only: CLIENT_LANGUAGES });
    if (!best || best.accuracy < MIN_CONFIDENCE) continue;
    read += 1;
    votes.set(best.lang, (votes.get(best.lang) ?? 0) + 1);
  }
  const [top] = [...votes].sort((a, b) => b[1] - a[1]);
  if (!top || top[1] * 2 <= read || top[0] === languageInfo(lang)?.provider) return null;
  return { language: top[0], sure: top[1] >= SURE_AT };
}

/** A language code's name, in the language of `reader`. */
export function languageName(code: string, reader: Lang): string {
  return new Intl.DisplayNames([languageInfo(reader)?.bcp47 ?? "en"], { type: "language" }).of(code) ?? code;
}
