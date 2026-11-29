// The bark catalogue: every NPC type's current reading of the game's greeting, farewell and
// pissed clips, from npc_bark and npc_bark_set.
//
// SERVER ONLY. A bark belongs to a type, not to an NPC, so it has no speakers; the voice is the
// acting team's voice_for of the type, and a type with none has nothing to voice yet.

import "server-only";

import { barkFileName, barkLineId } from "@/lib/contributions/naming";
import { shapedText } from "@/lib/generation/files";
import { PROVIDERS } from "@/lib/generation/providers";
import { currentConfig } from "@/lib/generation/settings";
import { spokenHash } from "@/lib/generation/spoken-hash";
import type { Lang } from "@/lib/lang";
import { sectionContext, type SearchContext } from "@/lib/places/catalogue";
import { readAs } from "@/lib/teams/store";

import type { VoicedBark } from "./search";

export const KINDS = ["greeting", "farewell", "pissed"] as const;
export type BarkKind = (typeof KINDS)[number];

export type BarkEntry = {
  /** n:{gameFile}:{type}. */
  id: string;
  gameFile: number;
  race: string;
  gender: string;
  flavor: string | null;
  /** 'orc-female-standard'. */
  type: string;
  kind: BarkKind;
  text: string;
  version: number;
  /** The voice that reads the type, or null when none has been chosen. */
  voice: string | null;
  /** 'barks/n557779-orc-female-standard.mp3', or null without a voice. */
  file: string | null;
  /** The game's voice sets that play this clip. */
  sets: number[];
};

export type BarkRow = Omit<BarkEntry, "id" | "type" | "file">;

export function entryOf(row: BarkRow): BarkEntry {
  return {
    ...row,
    id: barkLineId(row.gameFile, row.race, row.gender, row.flavor),
    type: [row.race, row.gender, row.flavor].filter(Boolean).join("-"),
    file: row.voice ? `barks/${barkFileName(row.gameFile, row.voice)}.mp3` : null,
  };
}

/** In type order, then greeting, farewell, pissed, then the game's file order. */
export async function barkCatalogue(lang: Lang): Promise<BarkEntry[]> {
  const rows = await readAs<BarkRow>(
    lang,
    `select b."gameFile", b."race", b."gender", b."flavor", b."kind", b."text", b."version",
            "voice_for"(b."race", b."gender", b."flavor") as "voice",
            coalesce((select array_agg(s."setId" order by s."setId") from "npc_bark_set" s
                       where s."race" = b."race" and s."gender" = b."gender"
                         and s."flavor" is not distinct from b."flavor"
                         and b."gameFile" = any(s."greeting" || s."farewell" || s."pissed")),
                     '{}') as "sets"
       from "npc_bark" b
      where b."lang" = $1 and b."isCurrent"
      order by b."race", b."gender", b."flavor" nulls first,
               array_position(array['greeting', 'farewell', 'pissed'], b."kind"), b."gameFile"`,
    [lang],
  );
  return rows.map(entryOf);
}

/** The types with barks, in catalogue order: the explorer's facet, numbered from 1. */
export function barkTypes(entries: BarkEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.type))];
}

/** What a bark sends to its voice under `provider`: the quest lines' shaping, with no NPC. */
export function spokenFor(entry: Pick<BarkEntry, "text" | "voice">, lang: Lang, provider: (typeof PROVIDERS)[number],
  raceTags: Record<string, string>): string {
  return shapedText(entry.text, lang, { voice: entry.voice ?? "", playerGender: null }, provider, raceTags, undefined);
}

/** The catalogue with each bark's spoken text and the hash a current take may carry under either provider. */
export async function voicedCatalogue(lang: Lang): Promise<VoicedBark[]> {
  const [entries, config] = await Promise.all([barkCatalogue(lang), currentConfig(lang)]);
  return entries.map((entry) => ({
    ...entry,
    spoken: entry.text,
    hashes: entry.voice
      ? PROVIDERS.map((provider) => spokenHash(spokenFor(entry, lang, provider, config.raceTags)))
      : [],
  }));
}

/** The quests section's live takes, reports and dirt, kept to barks. */
export async function barkContext(lang: Lang, seesMadeBy: boolean): Promise<SearchContext> {
  const context = await sectionContext("quests", lang, seesMadeBy);
  const isBark = (lineId: string) => lineId.startsWith("n:");
  return {
    ...context,
    takes: new Map([...context.takes].filter(([lineId]) => isBark(lineId))),
    reports: new Map([...context.reports].filter(([lineId]) => isBark(lineId))),
    ...(context.madeBy && { madeBy: new Map([...context.madeBy].filter(([lineId]) => isBark(lineId))) }),
  };
}
