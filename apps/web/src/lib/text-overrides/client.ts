import { withLang, type Lang, type Place } from "@/lib/lang";

import type { NarratedSource } from "./types";

const ROUTE = "/api/text-overrides";

/** Both resolve with the route's response, whatever its status; a network failure rejects. */
export function saveTextOverride(place: Place, source: NarratedSource, lineId: string, text: string): Promise<Response> {
  return fetch(withLang(place, `${ROUTE}?source=${source}`), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lineId, text }),
  });
}

export function dropTextOverride(place: Place, source: NarratedSource, lineId: string): Promise<Response> {
  return fetch(withLang(place, `${ROUTE}?source=${source}&lineId=${encodeURIComponent(lineId)}`), { method: "DELETE" });
}
