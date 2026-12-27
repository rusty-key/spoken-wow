/**
 * Which voices a batch can be spoken in, asked before it is queued: a line in a voice the
 * generator does not have is a job that can only fail, and an estimate that counts it is wrong.
 */
import "server-only";

import { readApiKey } from "@/lib/api-key";
import type { Lang } from "@/lib/lang";
import type { Rosters } from "@/lib/search";
import { pinnedVoices } from "@/lib/voices/references";

import { readPreference } from "./preference";
import { speakerFrom } from "./speakers/for";
import type { Provider } from "./speakers/speaker";

/** Whose key a batch spends, and the generator they chose for its language. */
export type Spender = { userId: string; provider: Provider };

/** A pinned voice's line is a fish.audio job in whatever batch it falls in. */
export async function pinnedFor(lang: Lang, provider: Provider): Promise<Set<string>> {
  return provider === "fish" ? new Set<string>() : pinnedVoices(lang);
}

/**
 * The voices each line's generator has in `lang`. Null where they cannot be read (no key, or the
 * provider is down): read as none, every line would be dropped as having no voice.
 */
export async function rostersFor(
  { userId, provider }: Spender,
  lang: Lang,
  pinned: ReadonlySet<string>,
): Promise<Rosters> {
  const preference = await readPreference(userId, lang);
  const read = async (from: Provider): Promise<ReadonlySet<string> | null> => {
    const key = await readApiKey(userId, from).catch(() => null);
    if (!key) return null;
    let speaker;
    try {
      speaker = speakerFrom(from, key, preference, userId);
    } catch {
      // A stored VoiceStudio connection that no longer decodes, which queueing refuses by name.
      return null;
    }
    const { ids, error } = await speaker.voices(lang);
    return error && ids.size === 0 ? null : new Set(ids.keys());
  };
  const [own, fish] = await Promise.all([read(provider), pinned.size > 0 ? read("fish") : null]);
  return (voice) => (pinned.has(voice) ? fish : own);
}
