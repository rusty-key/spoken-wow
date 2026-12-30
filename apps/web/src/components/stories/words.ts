/** English only, like the stories: the section is for site admins until it is released. */
import type { ClipState, StoryDoc } from "@/lib/stories/types";

export const TELLER_WORDS: Record<StoryDoc["teller"], string> = { horde: "Horde", alliance: "Alliance", any: "Both sides" };
export const KIND_WORDS: Record<StoryDoc["kind"], string> = { local: "Local", history: "History", legend: "Legend" };
export const LENGTH_WORDS: Record<StoryDoc["length"], string> = { short: "Short", medium: "Medium", long: "Long" };
export const STATE_WORDS: Record<ClipState, string> = { ready: "Ready", outdated: "Outdated", missing: "Not voiced", "no-voice": "Without a voice" };

/** `orc-male` as "Orc, male", in the page's words. */
export function tellerName(teller: string, facets: { race: Record<string, string>; gender: Record<string, string> }): string {
  const [race, gender] = teller.split("-");
  return `${facets.race[race] ?? race}, ${(facets.gender[gender] ?? gender).toLowerCase()}`;
}

export const clipsWord = (count: number) => `${count.toLocaleString()} ${count === 1 ? "clip" : "clips"}`;
