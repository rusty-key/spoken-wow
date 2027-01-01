import { withLang, type Lang, type Place } from "@/lib/lang";

const ROUTE = "/api/quests/lines/override";

/** Both resolve with the route's response, whatever its status; a network failure rejects. */
export function saveOverride(place: Place, file: string, lineId: string, text: string): Promise<Response> {
  return fetch(withLang(place, ROUTE), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file, lineId, text }),
  });
}

export function dropOverride(place: Place, file: string): Promise<Response> {
  return fetch(withLang(place, `${ROUTE}?file=${encodeURIComponent(file)}`), { method: "DELETE" });
}

/** The voices a marker can name, or null when they cannot be read. */
export async function markerVoices(place: Place): Promise<string[] | null> {
  const response = await fetch(withLang(place, `${ROUTE}/voices`)).catch(() => null);
  if (!response?.ok) return null;
  const body = (await response.json().catch(() => null)) as { voices?: string[] } | null;
  return body?.voices ?? null;
}
