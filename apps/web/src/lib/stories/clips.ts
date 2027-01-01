/**
 * The clips a story has: each said or yelled line once per teller who can tell it. A clip has no
 * row of its own. Its takes are filed under its id, and what it should say follows from the story,
 * the tellers and the acting team's voices.
 */
import "server-only";

import { DEFAULT_GAME } from "@/lib/game";
import { spokenHashes } from "@/lib/generation/files";
import { currentConfig } from "@/lib/generation/settings";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { liveTakes, type LiveTake } from "@/lib/takes/store";
import { gameOf } from "@/lib/teams/store";

import { storyClipFile, storyClipId } from "./naming";
import { currentStories, type StoredStory } from "./store";
import { readTellers, tellersOf, type Teller } from "./tellers";
import { kindOf, textOf, voiceTextOf, type ClipCounts, type ClipState } from "./types";

export type StoryClip = {
  id: string;
  story: string;
  title: string;
  /** The id of the line it says, in the story. */
  key: string;
  race: string;
  gender: "male" | "female";
  file: string;
  /** What the voice is sent, directions and all. */
  text: string;
  /** What chat shows. */
  shown: string;
  /** Null when the teller has none in the acting team. */
  voice: string | null;
};

export type ClipWithAudio = StoryClip & {
  state: ClipState;
  take: LiveTake | null;
};

export function clipsOf(story: Pick<StoredStory, "id" | "doc">, tellers: readonly Teller[]): StoryClip[] {
  const telling = tellersOf(tellers, story.doc.teller);
  return story.doc.parts.flatMap((part) =>
    part.lines.flatMap((line) =>
      kindOf(line) === "emote"
        ? []
        : telling.map(({ race, gender, voice }) => ({
            id: storyClipId(story.id, line.id, race, gender),
            story: story.id,
            title: story.doc.title,
            key: line.id,
            race,
            gender,
            file: storyClipFile(story.id, line.id, race, gender),
            text: voiceTextOf(line),
            shown: textOf(line),
            voice,
          })),
    ),
  );
}

/** Every clip of the stories that are not archived, or of the named ones. None where no story is told. */
export async function currentClips(lang: Lang, ids?: string[]): Promise<StoryClip[]> {
  if (lang !== BASE_LANG || (await gameOf(lang)) !== DEFAULT_GAME) return [];
  const [stories, tellers] = await Promise.all([currentStories(ids), readTellers()]);
  return stories.flatMap((story) => clipsOf(story, tellers));
}

export async function withAudio(clips: readonly StoryClip[]): Promise<ClipWithAudio[]> {
  if (clips.length === 0) return [];
  const only = clips.every((clip) => clip.story === clips[0].story) ? clips[0].story : undefined;
  const [takes, { raceTags }] = await Promise.all([
    liveTakes("stories", BASE_LANG, only),
    currentConfig(BASE_LANG),
  ]);
  const live = new Map(takes.map((take) => [take.file, take]));

  const state = (clip: StoryClip, take: LiveTake | null): ClipState => {
    if (!clip.voice) return "no-voice";
    if (!take) return "missing";
    // A take does not say which generator's layout its words were sent in, so any of them will do.
    const current =
      take.voice === clip.voice && spokenHashes(clip, BASE_LANG, raceTags).some((hash) => hash === take.spokenHash);
    return current ? "ready" : "outdated";
  };

  return clips.map((clip) => {
    const take = live.get(clip.file) ?? null;
    return { ...clip, state: state(clip, take), take };
  });
}

export async function clipCounts(): Promise<Map<string, ClipCounts>> {
  const counts = new Map<string, ClipCounts>();
  for (const { story, state } of await withAudio(await currentClips(BASE_LANG))) {
    const of = counts.get(story) ?? { total: 0, ready: 0, outdated: 0, missing: 0, "no-voice": 0 };
    of.total++;
    of[state]++;
    counts.set(story, of);
  }
  return counts;
}
