/**
 * The generator a quest line is spoken by: fish.audio when the collaborator has pinned its
 * voice in the language (lib/voices/pins.ts), and their choice of generator otherwise.
 *
 * Keyed on the line's own voice, the NPC's, because that is what the file is named for: a
 * gossip file shared by many NPCs is one voice, so a pin on it has one answer. The narrator
 * and a marked stretch go with the line, since one request speaks every turn of it.
 */
import "server-only";

import type { Lang } from "@/lib/lang";
import { lineIndex } from "@/lib/quests/catalogue";
import { pinnedVoices } from "@/lib/voices/pins";

import type { Provider } from "./providers";

/** fish.audio when `userId` pinned the line's voice in `lang`; undefined leaves the choice alone. */
export async function pinnedProvider(lineId: string, lang: Lang, userId: string): Promise<Provider | undefined> {
  const voice = (await lineIndex(lang)).get(lineId)?.[0]?.voice;
  if (!voice) return undefined;
  return (await pinnedVoices(lang, userId)).has(voice) ? "fish" : undefined;
}
