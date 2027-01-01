/** Voicing one clip, on the shared queue's terms. */
import "server-only";

import { failure } from "@/lib/generation/errors";
import { spokenFor } from "@/lib/generation/files";
import { layoutOf } from "@/lib/generation/layout";
import { regenerateNarrated } from "@/lib/generation/narrated";
import type { RegenerateResult } from "@/lib/generation/regenerate";
import { currentConfig } from "@/lib/generation/settings";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { spokenHash } from "@/lib/generation/spoken-hash";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { liveTake, type LiveTake } from "@/lib/takes/store";

import { currentClips, withAudio, type StoryClip } from "./clips";
import { parseStoryLineId } from "./naming";

const refused = (message: string, status: number): RegenerateResult => ({
  ok: false,
  failure: { ...failure("bad-request", message), status, fatal: false },
});

/** A take that is there already, as the result of a job that cost nothing. */
function keptTake(lineId: string, clip: StoryClip, take: LiveTake): RegenerateResult {
  return {
    ok: true,
    lineId,
    file: clip.file,
    version: take.version,
    bytes: take.bytes,
    characters: 0,
    credits: 0,
    costUsd: null,
    voice: clip.voice!,
    voiceId: take.voiceId ?? "",
    spokenText: clip.text,
    dictionaryVersion: null,
    sharedWith: 0,
  };
}

export async function regenerateStoryClip(
  id: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang; batchId?: string; queuedAt?: Date },
): Promise<RegenerateResult> {
  const lang = options.lang ?? BASE_LANG;
  const { speaker } = options;
  const parsed = parseStoryLineId(id);
  // Read as the job runs: the story may have been archived, or its line or teller taken out, since
  // it was queued.
  const clip = parsed && (await currentClips(lang, [parsed.story])).find((each) => each.id === id);
  if (!clip) return refused(`no clip ${id} in a current story`, 404);
  if (!clip.voice) return refused(`${clip.race} ${clip.gender} has no voice to tell stories in`, 409);

  // Voiced by hand while the job waited: doing it again would pay twice for the same words.
  const live = options.queuedAt && (await liveTake("stories", clip.file, lang));
  if (options.queuedAt && live && new Date(live.createdAt) > options.queuedAt) {
    const [{ state, take }] = await withAudio([clip]);
    if (state === "ready" && take && take.createdAt > options.queuedAt) return keptTake(id, clip, take);
  }

  const voices = await speaker.voices(lang);
  if (voices.error && voices.ids.size === 0) return { ok: false, failure: failure("auth", voices.error) };

  const { raceTags } = await currentConfig(lang);
  const spoken = spokenFor(clip, lang, layoutOf(speaker.provider, speaker.modelId), raceTags);
  return regenerateNarrated(
    "stories",
    { lineId: id, file: clip.file, voice: clip.voice, spoken, shown: clip.shown, hash: spokenHash(spoken) },
    createdBy,
    { ...options, lang },
  );
}
