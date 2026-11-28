// Voicing one bark, on the shared queue's terms: regenerateLine's refusals, lock, request and
// commit, over the bark catalogue. A bark has no NPC, so no NPC direction, and its seed is its
// game file, which is as stable.

import "server-only";

import { durationOf } from "@/lib/places/tools";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { failure, busy } from "@/lib/generation/errors";
import { BUSY, withTakeLock } from "@/lib/generation/lock";
import type { RegenerateResult } from "@/lib/generation/regenerate";
import { seedFor } from "@/lib/generation/seed";
import { currentConfig } from "@/lib/generation/settings";
import { spokenHash } from "@/lib/generation/spoken-hash";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { timesFor } from "@/lib/generation/word-times";
import { commitTake } from "@/lib/takes/commit";
import { isVoiceable } from "@/lib/text-gate";

import { barkCatalogue, spokenFor } from "./catalogue";

export async function regenerateBark(
  lineId: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang; batchId?: string },
): Promise<RegenerateResult> {
  const lang = options.lang ?? BASE_LANG;
  const { speaker } = options;
  const entry = (await barkCatalogue(lang)).find((candidate) => candidate.id === lineId);
  if (!entry) {
    return { ok: false, failure: { ...failure("bad-request", `no bark ${lineId}`), status: 404 } };
  }
  if (!entry.voice || !entry.file) {
    return {
      ok: false,
      failure: { ...failure("bad-request", `no voice reads ${entry.type} yet`), status: 409, fatal: false },
    };
  }
  const { voice, file } = entry;
  if (!isVoiceable({ skipReason: null, voice, lang, playerGender: null }, entry.text)) {
    return {
      ok: false,
      failure: { ...failure("bad-request", `${lineId} cannot be voiced as written`), status: 409, fatal: false },
    };
  }

  const voices = await speaker.voices(lang);
  if (voices.error && voices.ids.size === 0) return { ok: false, failure: failure("auth", voices.error) };
  const voiceId = voices.ids.get(voice);
  if (!voiceId) {
    return {
      ok: false,
      failure: failure("voice-missing", `${speaker.missing(voice)}. Create it on /voices before voicing this bark.`),
    };
  }

  const outcome = await withTakeLock("quests", file, async (): Promise<RegenerateResult> => {
    const config = await currentConfig(lang);
    const spokenText = spokenFor(entry, lang, speaker.provider, config.raceTags);
    const seed = seedFor(entry.gameFile, speaker.seedStrategy);
    const speech = await speaker.speak({ turns: [{ text: spokenText, voiceId }], lang, seed, dialogue: false });
    if (!speech.ok) return { ok: false, failure: speech.failure };

    const committed = await commitTake(
      "quests",
      file,
      speech.audio,
      {
        lineId,
        voice,
        narratorVoice: null,
        voiceId,
        modelId: speech.made.modelId,
        seed,
        characters: spokenText.length,
        credits: speech.credits,
        provider: speaker.provider,
        costUsd: speech.costUsd,
        settings: speech.made.settings,
        spokenHash: spokenHash(spokenText),
        dictionaryId: speech.made.dictionaryId,
        dictionaryVersion: speech.made.dictionaryVersion,
        leadIn: speech.leadIn,
        leadInSec: speech.leadInSec,
        createdBy,
        wordTimes: timesFor(entry.text, speech.words),
        shownText: entry.text,
      },
      { lang, batchId: options.batchId, measure: (clip) => durationOf(clip).catch(() => null) },
    );
    return {
      ok: true,
      lineId,
      file,
      version: committed.version,
      bytes: committed.bytes,
      characters: spokenText.length,
      credits: speech.credits,
      costUsd: speech.costUsd,
      seed,
      voice,
      voiceId,
      spokenText,
      dictionaryVersion: speech.made.dictionaryVersion,
      sharedWith: 0,
    };
  }, lang);

  return outcome === BUSY ? { ok: false, failure: busy(file) } : outcome;
}
