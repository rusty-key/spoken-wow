import { overrideSpokenHashes as bossHashes } from "@/lib/bosses/catalogue";
import type { Lang } from "@/lib/lang";
import { overrideSpokenHashes as placeHashes } from "@/lib/places/catalogue";
import { overrideSpokenHashes as readableHashes } from "@/lib/readables/catalogue";

import type { NarratedSource } from "./types";

const HASHES: Record<NarratedSource, (lang: Lang, lineId: string, text: string) => Promise<string[]>> = {
  places: placeHashes,
  bosses: bossHashes,
  readables: readableHashes,
};

/**
 * The hashes a take of a line speaking `text` can carry. The first, the flowing form's, is also
 * stored alone in "spokenHash", which a rolled-back release still matches on.
 */
export function overrideSpokenHashes(source: NarratedSource, lang: Lang, lineId: string, text: string): Promise<string[]> {
  return HASHES[source](lang, lineId, text);
}
