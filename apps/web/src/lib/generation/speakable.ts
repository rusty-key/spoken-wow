/**
 * Which voices a batch can be spoken in, asked before it is queued: a line in a voice the
 * generator does not have can only fail.
 */
import "server-only";

import { readApiKey } from "@/lib/api-key";
import type { Lang } from "@/lib/lang";
import type { Rosters } from "@/lib/search";
import { currentSession } from "@/lib/session";
import { pinnedVoices } from "@/lib/voices/pins";

import { readPreference } from "./preference";
import { speakerFrom } from "./speakers/for";
import type { Provider } from "./speakers/speaker";

export type Spender = { userId: string; provider: Provider };

export async function viewerSpender(lang: Lang): Promise<Spender | null> {
  const session = await currentSession();
  if (!session) return null;
  const userId = session.user.id;
  return { userId, provider: (await readPreference(userId, lang)).provider };
}

/** A line in a voice the spender pinned is a fish.audio job in whatever batch of theirs it falls in. */
export async function pinnedFor({ userId, provider }: Spender, lang: Lang): Promise<Set<string>> {
  return provider === "fish" ? new Set<string>() : pinnedVoices(lang, userId);
}

/**
 * Null when the voices cannot be read (no key, or the provider is down): an empty set would
 * drop every line as having no voice.
 */
export async function rosterOf({ userId, provider }: Spender, lang: Lang): Promise<ReadonlySet<string> | null> {
  const [preference, key] = await Promise.all([
    readPreference(userId, lang),
    readApiKey(userId, provider).catch(() => null),
  ]);
  if (!key) return null;
  let speaker;
  try {
    speaker = speakerFrom(provider, key, preference, userId);
  } catch {
    // A stored VoiceStudio connection that no longer decodes. Queueing says so by name.
    return null;
  }
  const { ids, error } = await speaker.voices(lang);
  return error && ids.size === 0 ? null : new Set(ids.keys());
}

export async function rostersFor(spender: Spender, lang: Lang, pinned: ReadonlySet<string>): Promise<Rosters> {
  const [own, fish] = await Promise.all([
    rosterOf(spender, lang),
    pinned.size > 0 ? rosterOf({ ...spender, provider: "fish" }, lang) : null,
  ]);
  return (voice) => (pinned.has(voice) ? fish : own);
}
