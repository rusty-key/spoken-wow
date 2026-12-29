/** English only, like the stories: the section is for site admins until it is released. */
import type { StoryDoc } from "@/lib/stories/types";

export const TELLER_WORDS: Record<StoryDoc["teller"], string> = { horde: "Horde", alliance: "Alliance", any: "Both sides" };
export const KIND_WORDS: Record<StoryDoc["kind"], string> = { local: "Local", history: "History", legend: "Legend" };
export const LENGTH_WORDS: Record<StoryDoc["length"], string> = { short: "Short", medium: "Medium", long: "Long" };
