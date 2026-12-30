/**
 * The generators a take can come from: the one list every type, check and label derives from.
 *
 * Free of server imports, because the profile form, the take history and the key section are
 * client components and need the names too.
 */
export const PROVIDERS = ["elevenlabs", "fish", "voicestudio"] as const;

export type Provider = (typeof PROVIDERS)[number];

export function isProvider(value: unknown): value is Provider {
  return (PROVIDERS as readonly unknown[]).includes(value);
}

/** How a provider is named to a person. */
export const PROVIDER_NAME: Record<Provider, string> = {
  elevenlabs: "ElevenLabs",
  fish: "fish.audio",
  voicestudio: "VoiceStudio",
};

/** Whether it says when each word starts, which cutting a book into its pages needs. */
export const TIMES_WORDS: Record<Provider, boolean> = { elevenlabs: true, fish: true, voicestudio: false };

/** Where a take's audio came from: a generator, or a pack the team imported. */
export const TAKE_PROVIDERS = [...PROVIDERS, "import"] as const;

export type TakeProvider = (typeof TAKE_PROVIDERS)[number];

export function isTakeProvider(value: unknown): value is TakeProvider {
  return (TAKE_PROVIDERS as readonly unknown[]).includes(value);
}

export const TAKE_PROVIDER_NAME: Record<TakeProvider, string> = { ...PROVIDER_NAME, import: "Imported" };

/** A key the profile stores: a generator's, or Gemini's or Anthropic's, which judge voices on /voices/design. */
export type KeyProvider = Provider | "gemini" | "anthropic";

export const KEY_PROVIDER_NAME: Record<KeyProvider, string> = { ...PROVIDER_NAME, gemini: "Gemini", anthropic: "Anthropic" };
