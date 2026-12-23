import { audioRelPath } from "@/lib/audio";
import type { CorpusLine } from "@/lib/corpus";
import { withLang, type Lang, type Place } from "@/lib/lang";
import { newestTakesBefore } from "@/lib/takes/store";
import type { DesignSample, LiveSample } from "@/lib/voice-design/types";

/**
 * Designed voices became slots' voices on 2026-11-29, so a line's take from before then is in the
 * voice a design sets out to replace, and the take worth comparing with by default.
 */
export const ORIGINAL_VOICE_BEFORE = new Date("2026-11-29T00:00:00Z");

export const liveTakeUrl = (place: Place, line: Pick<CorpusLine, "lineId" | "fileName">): string =>
  withLang(place, `/api/quests/audio/${audioRelPath(line)}`);

/** Each sampled line's live take and its take in the original voice, by line id; a line gone from the corpus has none. */
export async function liveTakes(
  place: Place,
  lang: Lang,
  index: Map<string, CorpusLine[]>,
  samples: readonly Pick<DesignSample, "lineId">[],
): Promise<Record<string, LiveSample>> {
  const lines = new Map<string, CorpusLine>();
  for (const { lineId } of samples) {
    const line = index.get(lineId)?.[0];
    if (line) lines.set(lineId, line);
  }
  const earlier = await newestTakesBefore("quests", [...new Set([...lines.values()].map(audioRelPath))], ORIGINAL_VOICE_BEFORE, lang);
  const live: Record<string, LiveSample> = {};
  for (const [lineId, line] of lines) {
    const take = earlier.get(audioRelPath(line));
    // The live take already is the original: picking it by version would only relabel it.
    live[lineId] = { src: liveTakeUrl(place, line), original: take && !take.isCurrent ? take.version : null };
  }
  return live;
}
