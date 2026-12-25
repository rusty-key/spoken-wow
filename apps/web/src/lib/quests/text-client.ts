import { withLang, type Place } from "@/lib/lang";
import type { QuestTextVersion } from "@/lib/quests/text";

const ROUTE = "/api/quests/lines/text";

type Line = { lineId: string; variant: number };
export type Outcome<T> = T | { error: string };

async function send<T>(place: Place, path: string, init?: RequestInit): Promise<Outcome<T>> {
  const response = await fetch(withLang(place, path), init).catch(() => null);
  if (!response) return { error: "network error" };
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return response.ok ? (body as T) : { error: body.error ?? `request failed (${response.status})` };
}

const json = (method: string, body: object): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export function readQuestText(place: Place, { lineId, variant }: Line) {
  const params = new URLSearchParams({ lineId, variant: String(variant) });
  return send<{ versions: QuestTextVersion[] }>(place, `${ROUTE}?${params}`);
}

/** `lines` in the answer are the ones written: a `$G` branch makes a plain line two. */
export function saveQuestText(
  place: Place,
  line: Line,
  edit: { text: string; note: string | null; expectedVersion: number },
) {
  return send<{ version: { lines: string[] } }>(place, ROUTE, json("PUT", { ...line, ...edit }));
}

export function restoreQuestText(place: Place, line: Line, version: number) {
  return send<{ version: QuestTextVersion }>(place, ROUTE, json("POST", { ...line, version }));
}
