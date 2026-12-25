// The barks filter vocabulary, and its translation to and from a query string. Client-safe: the
// catalogue is server-only, and the explorer's client components need these values.
//
// The explorer's facet filter is named `mapID` everywhere it is read (SearchBar, Explorer), so a
// bark's NPC type rides in it as its 1-based place in the catalogue's type list.

import * as places from "@/lib/places/filters";

export { REPORTS, SHORT_LINE, STATES, type Reports, type State } from "@/lib/places/filters";

export const FIELDS = ["any", "type", "text"] as const;

export type Field = (typeof FIELDS)[number];

/** `mapID` is the NPC type, as its 1-based place in barkTypes. */
export type LineFilters = Omit<places.LineFilters, "field" | "kind" | "recorded"> & { field?: Field };

export function filterParams({ field, mapID, ...shared }: LineFilters): URLSearchParams {
  const params = places.filterParams(shared);
  if (field && field !== "any") params.set("field", field);
  if (mapID !== undefined) params.set("type", String(mapID));
  return params;
}

export function filtersFromParams(params: URLSearchParams): LineFilters {
  const { field: _field, kind: _kind, recorded: _recorded, ...shared } = places.filtersFromParams(params);
  const type = Number(params.get("type"));
  return {
    ...shared,
    field: places.oneOf(params.get("field"), FIELDS),
    mapID: Number.isInteger(type) && type > 0 ? type : undefined,
  };
}
