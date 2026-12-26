import type { BarkEntry } from "./catalogue";

/** The types with barks, in catalogue order: the explorer's facet, numbered from 1. */
export function barkTypes(entries: BarkEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.type))];
}
