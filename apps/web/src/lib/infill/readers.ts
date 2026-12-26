/** The races and classes a line is voiced for. CLIENT-SAFE. */
import { CLASSES, RACES, type Kind, type Reader } from "./words";

export type Side = "alliance" | "horde";

/** RACES lists the Alliance's five first. */
const RACES_OF: Record<Side, readonly string[]> = { alliance: RACES.slice(0, 5), horde: RACES.slice(5) };

/**
 * Everyone a phrase holding `kinds` is said for. One with both says the class alone (./words,
 * classAlone): every pair would be ninety recordings of one phrase. All nine classes on either side:
 * which classes a race can be in WoW Forever is not known here, and a missing one would hear "adventurer".
 */
export function readersFor(kinds: readonly Kind[], side: Side | null): Reader[] {
  if (kinds.includes("class")) return CLASSES.map((own) => ({ race: null, class: own }));
  if (!kinds.includes("race")) return [];
  return (side ? RACES_OF[side] : RACES).map((race) => ({ race, class: null }));
}
