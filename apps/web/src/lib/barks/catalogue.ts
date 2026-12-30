// Every NPC type's current reading of the game's greeting, farewell and pissed clips. A bark belongs
// to a type, not to an NPC, so it has no speakers; the voice is the acting team's for the type. A
// type no NPC of a set has any more keeps its rows, unlisted.

import "server-only";

import { barkFileName, barkLineId, parseBarkLineId } from "@/lib/contributions/naming";
import { DEFAULT_GAME } from "@/lib/game";
import { shapedText } from "@/lib/generation/files";
import { LAYOUTS, type Layout } from "@/lib/generation/layout";
import { currentConfig } from "@/lib/generation/settings";
import { spokenHash } from "@/lib/generation/spoken-hash";
import type { Lang } from "@/lib/lang";
import { sectionContext, type SearchContext } from "@/lib/places/catalogue";
import { gameOf, readAs } from "@/lib/teams/store";
import { newVoiceName } from "@/lib/voices/roster";

import type { VoicedBark } from "./search";

export type BarkKind = "greeting" | "farewell" | "pissed";

export type BarkEntry = {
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
  /** Null when the acting team has chosen none for the type. */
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
    type: newVoiceName(row.race, row.gender, row.flavor),
    file: row.voice ? `barks/${barkFileName(row.gameFile, row.voice)}.mp3` : null,
  };
}

/** Whether the language is read in a game with barks: the clips are Classic's, and `npc_bark` names no game. */
export async function hasBarks(lang: Lang): Promise<boolean> {
  return (await gameOf(lang)) === DEFAULT_GAME;
}

/** In type order, then greeting, farewell, pissed, then the game's file order. None in a game without barks. */
export async function barkCatalogue(lang: Lang, gameFile?: number): Promise<BarkEntry[]> {
  if (!(await hasBarks(lang))) return [];
  const rows = await readAs<BarkRow>(
    lang,
    `with "played" as (
       select p."setId", p."race", p."gender", p."flavor", f."gameFile"
         from "npc_bark_pair" p
         join "npc_bark_set" s on s."setId" = p."setId",
              unnest(s."greeting" || s."farewell" || s."pissed") as f("gameFile"))
     select b."gameFile", b."race", b."gender", b."flavor", b."kind", b."text", b."version",
            "voice_for"(b."race", b."gender", b."flavor") as "voice",
            array_agg(distinct p."setId") as "sets"
       from "npc_bark" b
       join "played" p on p."gameFile" = b."gameFile" and p."race" = b."race"
        and p."gender" = b."gender" and p."flavor" is not distinct from b."flavor"
      where b."lang" = $1 and b."isCurrent" and ($2::int is null or b."gameFile" = $2)
      group by b."id"
      order by b."race", b."gender", b."flavor" nulls first,
               array_position(array['greeting', 'farewell', 'pissed'], b."kind"), b."gameFile"`,
    [lang, gameFile ?? null],
  );
  return rows.map(entryOf);
}


/** What a bark sends to its voice in `layout`: the quest lines' shaping, with no NPC. */
export function spokenFor(entry: Pick<BarkEntry, "text" | "voice">, lang: Lang, layout: Layout,
  raceTags: Record<string, string>): string {
  return shapedText(entry.text, lang, { voice: entry.voice ?? "", playerGender: null }, layout, raceTags, undefined);
}

/** The catalogue with the hash a current take of each bark may carry, in any layout. */
export async function voicedCatalogue(lang: Lang): Promise<VoicedBark[]> {
  const [entries, config] = await Promise.all([barkCatalogue(lang), currentConfig(lang)]);
  return entries.map((entry) => ({
    ...entry,
    hashes: entry.voice
      ? LAYOUTS.map((layout) => spokenHash(spokenFor(entry, lang, layout, config.raceTags)))
      : [],
  }));
}

/** The quests section's live takes, reports and dirt, kept to barks. */
export async function barkContext(lang: Lang, seesMadeBy: boolean): Promise<SearchContext> {
  return sectionContext("quests", lang, seesMadeBy, { folder: "barks", lineIdPrefix: "n:" });
}

export async function barkEntry(lang: Lang, lineId: string): Promise<BarkEntry | undefined> {
  const key = parseBarkLineId(lineId);
  return key ? (await barkCatalogue(lang, key.gameFile)).find((entry) => entry.id === lineId) : undefined;
}

/** Whether a quests file is a current bark's, e.g. 'barks/n557779-orc-female-v1.mp3'. */
export async function isBarkFile(lang: Lang, file: string): Promise<boolean> {
  const gameFile = /^barks\/n(-?\d+)-/.exec(file)?.[1];
  return gameFile !== undefined && (await barkCatalogue(lang, Number(gameFile))).some((entry) => entry.file === file);
}
