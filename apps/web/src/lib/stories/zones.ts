/** The zones a story can be set in, by English name. The continents and the world are not zones. */
import "server-only";

import { KNOWN_ZONES } from "@/lib/quests/sightings";

export const zoneIds: ReadonlyMap<string, number> = new Map([...KNOWN_ZONES].map(([id, name]) => [name, id]));
