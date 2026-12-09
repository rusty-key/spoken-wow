/**
 * Directions for voices whose character lies in how they speak: S3 fits its delivery to each
 * line's feeling, so an undead grows lively and a furbolg female loses her growl. furbolg-male's
 * deep voice keeps its character without one.
 *
 * Suggested, never applied: each language's references differ, and only its maintainers can hear
 * whether one suits them. Keyed by slot, then by race. Client-safe: the voices list reads it.
 */
const SUGGESTED: Readonly<Record<string, string>> = {
  scourge: "slow, flat, hollow, little pitch variation",
  abomination: "slow, dim-witted, deep guttural voice",
  ancient: "ancient, slow, deep, resonant",
  "elemental-earth": "deep, rumbling, slow",
  "elemental-nature": "drawling, dragging out every syllable",
  "furbolg-female": "raspy, growly, prickly",
};

export function suggestedDirection(slot: string): string | undefined {
  return SUGGESTED[slot] ?? SUGGESTED[slot.split("-")[0]];
}
