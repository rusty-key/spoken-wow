/**
 * The races and classes a line is voiced for, by the ids the game client reports (UnitRace and
 * UnitClass), which do not change with its language. CLIENT-SAFE.
 */
import { CLASSES, RACES, type Kind, type Reader } from "./words";

export type Side = "alliance" | "horde";

export const RACE_IDS: Record<(typeof RACES)[number], number> = {
  human: 1, dwarf: 3, "night elf": 4, gnome: 7, "high order skyborne": 95,
  orc: 2, undead: 5, tauren: 6, troll: 8, "windshaper skyborne": 96,
};

export const CLASS_IDS: Record<(typeof CLASSES)[number], number> = {
  warrior: 1, paladin: 2, hunter: 3, rogue: 4, priest: 5, shaman: 7, mage: 8, warlock: 9, druid: 11,
};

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
