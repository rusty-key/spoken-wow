/** The races and classes a line is voiced for. CLIENT-SAFE. */
import { CLASSES, RACES, type Kind, type Reader } from "./words";

export type Side = "alliance" | "horde";

/** RACES lists the Alliance's five first. */
const RACES_OF: Record<Side, readonly string[]> = { alliance: RACES.slice(0, 5), horde: RACES.slice(5) };

/**
 * Everyone a phrase holding `kinds` is said for. All nine classes on either side: which classes a
 * race can be in WoW Forever is not known here, and a missing one would hear "adventurer".
 */
export function readersFor(kinds: readonly Kind[], side: Side | null): Reader[] {
  const races = kinds.includes("race") ? (side ? RACES_OF[side] : RACES) : [null];
  const classes = kinds.includes("class") ? CLASSES : [null];
  return races.flatMap((race) => classes.map((each) => ({ race, class: each })));
}
