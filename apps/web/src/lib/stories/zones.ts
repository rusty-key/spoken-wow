/** The zones a story can be set in, by English name. The continents and the world are not zones. */
import "server-only";

import { zoneSeed } from "@/lib/places/tools";

const NOT_ZONES = new Set(["947", "1414", "1415"]);

export const zoneIds: ReadonlyMap<string, number> = new Map(
  Object.entries(zoneSeed).flatMap(([id, zone]) =>
    Array.isArray(zone) || NOT_ZONES.has(id) ? [] : [[zone.name, Number(id)] as const],
  ),
);
