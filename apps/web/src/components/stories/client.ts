import { withLang, type Place } from "@/lib/lang";
import type { Problem, StoryDoc } from "@/lib/stories/types";

/** What the story routes answer with: the story as stored. */
export type StoryAnswer = {
  id: string;
  version: number;
  story: StoryDoc;
  archivedAt: string | null;
  /** Of a save: lines whose words are said elsewhere too. */
  warnings?: Problem[];
};

export type Failure = { status: number; error: string; problems?: Problem[]; currentVersion?: number | null };
export type Answer<T> = { ok: true; data: T } | ({ ok: false } & Failure);

export async function callStories<T>(place: Place, path: string, method = "GET", body?: unknown): Promise<Answer<T>> {
  const response = await fetch(withLang(place, `/api/stories/${path}`), {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => null);
  if (!response) return { ok: false, status: 0, error: "Could not reach the server." };
  const data = await response.json().catch(() => null);
  if (response.ok && data) return { ok: true, data };
  return { ok: false, error: `The request failed (${response.status}).`, ...data, status: response.status };
}
