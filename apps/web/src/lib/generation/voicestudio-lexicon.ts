/**
 * VoiceStudio's service does not share Spoken's database, so the lexicon is applied to the text
 * before the request, with phonemes in OmniVoice's bracketed CMU syntax.
 */
import type { Lang } from "@/lib/lang";
import { memoByTeamLang } from "@/lib/memo";

import { lexiconStamp, readLexicon } from "./dictionary";
import { compileFishLexicon, fishRules, type FishRule } from "./fish-lexicon";
import type { LexiconEntry } from "./lexicon";
import { lexiconVersion } from "./lexicon-version";

const lexiconKey = Symbol.for("spoken.voicestudio-lexicon.by-lang");

export function voiceStudioRules(entries: LexiconEntry[], lang: Lang): FishRule[] {
  return fishRules(entries, lang, (arpabet) => `[${arpabet}]`);
}

/** A language's lexicon, rebuilt only when it changes; `version` is recorded with each take. */
export async function voiceStudioLexicon(
  lang: Lang,
): Promise<{ apply: (text: string) => string; version: string | null }> {
  return memoByTeamLang(lexiconKey, lang, await lexiconStamp(lang), async () => {
    const rules = voiceStudioRules((await readLexicon(lang)).entries, lang);
    return { apply: compileFishLexicon(rules), version: lexiconVersion("voicestudio", rules) };
  });
}
