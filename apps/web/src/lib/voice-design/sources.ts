/** What What's different and revise both read: a sample line's take and who the voice is for. */
import "server-only";

import fs from "node:fs/promises";

import { audioRelPath } from "@/lib/audio";
import { blobBytes } from "@/lib/blobs/where";
import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";
import { lineIndex } from "@/lib/quests/catalogue";
import { livePath, takePath } from "@/lib/takes/store";

import type { Analysis, Design } from "./types";

export async function lineTake(line: CorpusLine, lang: Lang, version?: number): Promise<Buffer | null> {
  const file = audioRelPath(line);
  const bytes = version === undefined ? await livePath("quests", file, lang) : await takePath("quests", file, version, lang);
  if (bytes.kind === "blob") return blobBytes(bytes.key, bytes.lang ?? lang);
  if (bytes.kind === "file") return fs.readFile(bytes.path).catch(() => null);
  return null;
}

export const corpusLine = async (lang: Lang, lineId: string): Promise<CorpusLine | null> => (await lineIndex(lang)).get(lineId)?.[0] ?? null;

/** Who the voice is for: the version's own description, else the blind comparison it came from. */
export async function archetypeOf(
  design: Design,
  lang: Lang,
  analysis: (lang: Lang, id: string) => Promise<Analysis | null>,
): Promise<string> {
  const own = design.analysis?.archetype;
  if (typeof own === "string") return own;
  if (!design.analysisId) return "";
  const found = await analysis(lang, design.analysisId);
  const label = Object.entries(found?.labels ?? {}).find(([, slot]) => slot === design.slot)?.[0];
  return (label && found?.result.voices[label]?.archetype) || "";
}
