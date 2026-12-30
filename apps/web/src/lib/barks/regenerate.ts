// Voicing one bark on the shared queue. A bark has no NPC, so no NPC direction.

import "server-only";

import { durationOf } from "@/lib/places/tools";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { failure } from "@/lib/generation/errors";
import { spokenFor } from "@/lib/generation/files";
import { layoutOf } from "@/lib/generation/layout";
import { regenerateNarrated } from "@/lib/generation/narrated";
import type { RegenerateResult } from "@/lib/generation/regenerate";
import { currentConfig } from "@/lib/generation/settings";
import { spokenHash } from "@/lib/generation/spoken-hash";
import type { Speaker } from "@/lib/generation/speakers/speaker";
import { isVoiceable } from "@/lib/text-gate";

import { barkEntry } from "./catalogue";

export async function regenerateBark(
  lineId: string,
  createdBy: string,
  options: { speaker: Speaker; lang?: Lang; batchId?: string },
): Promise<RegenerateResult> {
  const lang = options.lang ?? BASE_LANG;
  const { speaker } = options;
  const entry = await barkEntry(lang, lineId);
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

  const { raceTags } = await currentConfig(lang);
  const spoken = spokenFor(entry, lang, layoutOf(speaker.provider, speaker.modelId), raceTags);
  return regenerateNarrated(
    "quests",
    { lineId, file, voice, spoken, shown: entry.text, hash: spokenHash(spoken) },
    createdBy,
    { ...options, lang, measure: (clip) => durationOf(clip).catch(() => null) },
  );
}
