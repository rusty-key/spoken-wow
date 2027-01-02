/** Client-safe: the row's Regenerate button and the server's voice-ready filter must agree. */
import type { Layout } from "./layout";
import { slotsOf } from "./narration";
import { SHAPE } from "./speakers/shape";

/**
 * Read off the shaped text: a layout can turn what the raw text gives the narrator into the NPC's
 * cue. Player tokens stay as written.
 */
function slotsIn(layout: Layout, text: string, voice: string): string[] {
  // Only a bracket or a marker changes who speaks. Shaping every line of a search is slow.
  if (!/[<_[]/.test(text)) return text.trim() ? [voice] : [];
  return slotsOf(SHAPE[layout](text, undefined), voice);
}

/** The first voice the line needs that `exists` says no to, or undefined when it has them all. */
export function absentVoice(text: string, voice: string, layout: Layout, exists: (slot: string) => boolean): string | undefined {
  return slotsIn(layout, text, voice).find((slot) => !exists(slot));
}

/** False for a text with nothing to say, which generating refuses. */
export function hasEveryVoice(text: string, voice: string, layout: Layout, exists: (slot: string) => boolean): boolean {
  const slots = slotsIn(layout, text, voice);
  return slots.length > 0 && slots.every(exists);
}
