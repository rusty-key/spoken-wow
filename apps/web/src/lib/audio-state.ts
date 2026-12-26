/**
 * Where a line's audio stands, as every explorer filters on it. Client-safe: the filter bars
 * import it.
 *
 * untranslated = no audio, and no text in this language to make it from; missing = text and no
 * audio; stale = the audio was made from text that has since changed; current = audio, and its
 * text has not moved. A line that cannot be voiced yet (no voice, a token only the game fills in)
 * stays in missing, so that whoever works through it finds the cause to fix.
 *
 * "Pronunciation moved" is a checkbox, not a state, because current audio can carry it too.
 */
export const AUDIO_STATES = ["untranslated", "missing", "stale", "current"] as const;

export type AudioState = (typeof AUDIO_STATES)[number];

/**
 * What the audio buttons show: every filter applied except the audio state, so pressing No audio
 * does not zero the Outdated count beside it.
 */
export type StateCounts = Record<AudioState, number> & { all: number };

export function hasTake(state: AudioState): boolean {
  return state === "stale" || state === "current";
}

/** The state once the line's text is rewritten: a take is outdated, and a first text can be voiced. */
export function rewrittenState(state: AudioState): AudioState {
  return hasTake(state) ? "stale" : "missing";
}

/**
 * Lines matched under every filter but the state, split into the buttons' counts and the lines
 * the pressed state shows. For lines that each know their state, as places, bosses and readables do.
 */
export function byState<T extends { state: AudioState }>(
  unstated: T[],
  state: AudioState | undefined,
): { counts: StateCounts; matched: T[] } {
  const counts: StateCounts = { all: unstated.length, untranslated: 0, missing: 0, stale: 0, current: 0 };
  for (const line of unstated) counts[line.state]++;
  return { counts, matched: state ? unstated.filter((line) => line.state === state) : unstated };
}

/**
 * The audio state off a query string, as `state` -- the key places and readables use -- or from
 * the two checkboxes quests had before the three explorers were aligned (?missing=1 and
 * ?outdated=1), so a link made then still opens the view it was made of.
 */
export function audioStateFromParams(params: URLSearchParams): AudioState | undefined {
  const state = params.get("state");
  if ((AUDIO_STATES as readonly string[]).includes(state ?? "")) return state as AudioState;
  if (params.get("missing") === "1") return "missing";
  if (params.get("outdated") === "1") return "stale";
  return undefined;
}
