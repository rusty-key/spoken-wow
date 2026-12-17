import crypto from "node:crypto";

import type { FishRule } from "./fish-lexicon";

/**
 * What a take records as its dictionaryVersion when the lexicon is applied to the text: a digest
 * of the rules applied rather than of the stored entries, so an edit the provider cannot use
 * (another language's IPA) does not look like a change to its takes.
 */
export function lexiconVersion(provider: string, rules: FishRule[]): string | null {
  if (rules.length === 0) return null;
  const digest = crypto.createHash("sha256").update(JSON.stringify(rules)).digest("hex");
  return `${provider}:${digest.slice(0, 16)}`;
}
