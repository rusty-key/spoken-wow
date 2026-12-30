/** Which clips a batch voices. The site, the queue route and the API all ask here. */
import "server-only";

import type { Plan } from "@/lib/generation/batch-plan";
import type { Provider } from "@/lib/generation/speakers/speaker";
import { knownRoster } from "@/lib/generation/voice-ready";
import type { Lang } from "@/lib/lang";

import { currentClips, withAudio, type ClipWithAudio } from "./clips";
import { isStoryId, parseStoryLineId, storyLineId } from "./naming";

export const ONLY = ["needed", "all"] as const;

export type Selection = {
  /** Of stories, of their lines or of single clips. */
  ids: string[];
  /** `orc-male`; all who can tell the story by default. */
  tellers?: string[];
  /** `needed` leaves out the clips that are ready. */
  only: (typeof ONLY)[number];
};

const storyOf = (id: string) => (isStoryId(id) ? id : (parseStoryLineId(id)?.story ?? null));

/** `matched` counts the clips asked for that are not left out as ready. */
export async function planStories(
  { ids, tellers, only }: Selection,
  lang: Lang,
  provider: Provider,
  userId: string,
): Promise<Plan> {
  const stories = [...new Set(ids.flatMap((id) => storyOf(id) ?? []))];
  const wanted = new Set(ids);
  const known = new Set<string>();
  const [clips, roster] = await Promise.all([
    currentClips(lang, stories),
    knownRoster(userId, lang, provider),
  ]);
  const named = clips.filter((clip) => {
    const by = [clip.id, storyLineId(clip.story, clip.key), clip.story].filter((id) => wanted.has(id));
    by.forEach((id) => known.add(id));
    return by.length > 0 && (!tellers || tellers.includes(`${clip.race}-${clip.gender}`));
  });

  const plan: Plan = { jobs: [], matched: 0, dropped: {}, unknown: [...wanted].filter((id) => !known.has(id)) };
  const drop = (why: string) => (plan.dropped[why] = (plan.dropped[why] ?? 0) + 1);
  for (const clip of only === "needed" ? (await withAudio(named)).filter(isNeeded) : named) {
    plan.matched++;
    if (!clip.voice) drop("no-voice");
    else if (roster && !roster.has(clip.voice)) drop("voice-missing");
    else {
      plan.jobs.push({
        lineId: clip.id,
        file: clip.file,
        npcName: `${clip.title}, ${clip.race} ${clip.gender}`,
        preview: clip.text.slice(0, 120),
        characters: clip.text.length,
      });
    }
  }
  return plan;
}

const isNeeded = (clip: ClipWithAudio) => clip.state !== "ready";
