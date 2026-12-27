/**
 * Which lines somebody's own generator has every voice for, asked once for a whole search.
 */
import "server-only";

import { readApiKey } from "@/lib/api-key";
import type { Lang } from "@/lib/lang";
import { pinnedVoices } from "@/lib/voices/pins";

import { layoutOf } from "./layout";
import { absentVoice, hasEveryVoice } from "./needed-voice";
import { readPreference, type Preference } from "./preference";
import type { Provider } from "./providers";
import { speakerFrom } from "./speakers/for";

/** The voices could not be read. An empty answer would say no line can be voiced. */
export class VoicesUnread extends Error {}

/** A 409 for VoicesUnread, for a route's catch; anything else is thrown on. */
export function voicesUnreadResponse(error: unknown): Response {
  if (!(error instanceof VoicesUnread)) throw error;
  return Response.json({ error: error.message, code: "voices_unread", kind: "auth" }, { status: 409 });
}

export type HasVoices = (text: string, voice: string) => boolean;

/**
 * The voices `userId` pinned to fish.audio in `lang`, and what decides whether fish.audio can
 * speak them. Null when nothing is pinned.
 */
export async function pinnedReferences(userId: string, lang: Lang, preference: Preference) {
  const voices = await pinnedVoices(lang, userId);
  if (voices.size === 0) return null;
  const fishKey = await readApiKey(userId, "fish").catch(() => null);
  const references = await speakerFrom("fish", fishKey ?? "", preference).voices(lang);
  return { voices, references: new Set(references.ids.keys()), noApiKey: !fishKey };
}

/** Null without a key. Throws VoicesUnread when the voices cannot be read. */
async function ownRoster(userId: string, lang: Lang, provider: Provider, preference: Preference): Promise<ReadonlySet<string> | null> {
  const key = await readApiKey(userId, provider).catch(() => null);
  if (!key) return null;
  let read;
  try {
    read = await speakerFrom(provider, key, preference, userId).voices(lang);
  } catch (error) {
    throw new VoicesUnread(`your voices could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (read.error && read.ids.size === 0) throw new VoicesUnread(`your voices could not be read: ${read.error}`);
  return new Set(read.ids.keys());
}

const ownRosterOrNull: typeof ownRoster = (...args) =>
  ownRoster(...args).catch((error) => {
    if (error instanceof VoicesUnread) return null;
    throw error;
  });

/** Who speaks a line in `voice`: the voices that generator has, null when unknown, and its layout. */
async function generatorsOf(userId: string, lang: Lang, provider: Provider | undefined, readOwn: typeof ownRoster) {
  const preference = await readPreference(userId, lang);
  const chosen = provider ?? preference.provider;
  const [own, pinned] = await Promise.all([
    readOwn(userId, lang, chosen, preference),
    chosen === "fish" ? null : pinnedReferences(userId, lang, preference),
  ]);
  const fish = pinned && !pinned.noApiKey ? pinned.references : null;
  const generatorOf = (voice: string) => {
    const isPinned = pinned?.voices.has(voice);
    return { roster: isPinned ? fish : own, layout: layoutOf(isPinned ? "fish" : chosen, preference.fish.model) };
  };
  return { noKey: !own && !fish, generatorOf };
}

/** @param provider the one a batch is queued on, when it is already fixed. */
export async function voicesFor(userId: string, lang: Lang, provider?: Provider): Promise<HasVoices> {
  const { noKey, generatorOf } = await generatorsOf(userId, lang, provider, ownRoster);
  if (noKey) throw new VoicesUnread("your voices could not be read: no key is set for your generator");
  return (text, voice) => {
    const { roster, layout } = generatorOf(voice);
    return roster !== null && hasEveryVoice(text, voice, layout, (slot) => roster.has(slot));
  };
}

/** The voices of `userId`'s own generator, or null when they cannot be read. */
export async function knownRoster(userId: string, lang: Lang, provider?: Provider): Promise<ReadonlySet<string> | null> {
  const preference = await readPreference(userId, lang);
  return ownRosterOrNull(userId, lang, provider ?? preference.provider, preference);
}

/**
 * Whether a line can only fail in a batch, for want of a voice. Unlike `voicesFor`, a generator
 * that cannot be read misses nothing, so its lines stay and queueing names the missing key.
 */
export async function missingVoiceFor(userId: string, lang: Lang, provider?: Provider): Promise<(text: string, voice: string) => boolean> {
  const { generatorOf } = await generatorsOf(userId, lang, provider, ownRosterOrNull);
  return (text, voice) => {
    const { roster, layout } = generatorOf(voice);
    return roster !== null && absentVoice(text, voice, layout, (slot) => roster.has(slot)) !== undefined;
  };
}
