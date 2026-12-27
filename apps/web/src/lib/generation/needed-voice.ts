/** Client-safe: the row's Regenerate button and the server's voice-ready filter must agree. */
import { slotsOf } from "./narration";

/** The first voice the line needs that `exists` says no to, or undefined when it has them all. */
export function absentVoice(text: string, voice: string, exists: (slot: string) => boolean): string | undefined {
  return slotsOf(text, voice).find((slot) => !exists(slot));
}

/** False for a text with nothing to say, which generating refuses. */
export function hasEveryVoice(text: string, voice: string, exists: (slot: string) => boolean): boolean {
  const slots = slotsOf(text, voice);
  return slots.length > 0 && slots.every(exists);
}
