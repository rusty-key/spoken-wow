/**
 * What /voices/design sends of a slot's versions. Most of the page's weight is players' notes and
 * the samples of versions it never shows, so a page load leaves those out and a slot fetches them
 * whole when it opens.
 */
import { donenessOf, onPage } from "./groups";
import type { Design } from "./types";

/** Players' votes are for the people who design the language's voices, not every viewer of /voices. */
export const forViewer = (design: Design, designer: boolean): Design => (designer ? design : { ...design, showings: [], feedbackSummary: null });

/**
 * One slot's versions, newest first. Those on the page go whole, and so does the one below the
 * newest, which deleting the newest brings back. Older ones keep only what their ids, voices and
 * version numbers need. A finished slot starts folded, so its notes wait too, and `partial` says
 * to fetch the slot when it opens.
 */
export function sentDesigns(designs: Design[]): { designs: Design[]; partial: boolean } {
  const whole = new Set([...onPage(designs), designs[1]].filter((design) => design !== undefined).map((design) => design.id));
  const finished = donenessOf(designs[0] ?? null) === "good";
  let partial = false;
  const sent = designs.map((design) => {
    if (!whole.has(design.id)) return { ...design, samples: [], previews: [], showings: [], feedbackSummary: null };
    if (finished && design.showings.some((showing) => showing.notes.length > 0)) {
      partial = true;
      return { ...design, showings: design.showings.map((showing) => ({ ...showing, notes: [] })) };
    }
    return design;
  });
  return { designs: sent, partial };
}
