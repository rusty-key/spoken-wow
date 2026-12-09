/**
 * Directions worth trying on fish.audio's S3 models, for the voices whose character lies in how
 * they speak rather than in the voice itself. S3 fits its delivery to each line's feeling, and on
 * these voices that feeling covers the character: an undead's flat, slow delivery grows lively,
 * a furbolg female loses her growl.
 *
 * Heard on koKR references: scourge voices and furbolg-female clearly better with
 * these; abomination, ancient and the earth and nature elementals fine without and better with.
 * furbolg-male is left out: his voice is deep enough to keep its character through any feeling.
 *
 * Suggested, never applied: a language's references differ, and only its maintainers can hear
 * whether one suits them. Keyed by slot, then by race, and written bare, as the direction boxes
 * show directions.
 *
 * Client-safe: the voices list reads it.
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
