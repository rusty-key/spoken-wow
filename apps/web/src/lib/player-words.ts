/**
 * The site's typed face of pipelines/lib/player-words.mjs, which pack builds run without a
 * TypeScript loader. CLIENT-SAFE: the explorer asks the text gate, and the gate asks this.
 */
import * as words from "../../../../pipelines/lib/player-words.mjs";
import type { Game } from "./game";
import type { Lang, PlayerWords } from "./lang";

export const branchesOnPlayerGender = words.branchesOnPlayerGender as (text: string) => boolean;

export const playerGenderSides = words.playerGenderSides as (text: string) => [string, string];

type ReaderTokens = Record<"N" | "C" | "R", number>;
export const playerTokenCounts = words.playerTokenCounts as (
  text: string,
  lang: Lang,
  game?: Game,
) => { G: number; m: ReaderTokens; f: ReaderTokens };

/** In `game`'s words for the language; absent means Classic's. */
export const speakPlayerTokens = words.speakPlayerTokens as (
  text: string,
  lang: Lang,
  playerGender?: "m" | "f" | null,
  game?: Game,
) => string;

export const speakQuestTokens = words.speakQuestTokens as typeof speakPlayerTokens;

/** Words as stored, trimmed, or null where any is missing or unspeakable. */
export const validPlayerWords = words.validPlayerWords as (value: unknown) => PlayerWords | null;

export const PLAYER_WORD_LIMIT = words.WORD_LIMIT as number;

/** Whether Spoken has default words for `lang`, which a row's words replace. */
export const hasBuiltinPlayerWords = words.hasBuiltinPlayerWords as (lang: string) => boolean;

export const hasRegisteredPlayerWords = words.hasRegisteredPlayerWords as (lang: string, game?: Game) => boolean;

export const DECLENSION = words.DECLENSION as RegExp;

export const CLIENT_ESCAPE = words.CLIENT_ESCAPE as RegExp;

export const samePlayerWords = words.samePlayerWords as (a: unknown, b: unknown) => boolean;

export const isBuiltinPlayerWords = words.isBuiltinPlayerWords as (lang: string, value: unknown) => boolean;

export const builtinPlayerWordsOf = words.builtinPlayerWordsOf as (lang: string) => PlayerWords | null;

/** The `language` column holding the game's words, quoted for SQL. */
export const playerWordsColumn = words.playerWordsColumn as (game: Game) => string;

export const playerWordsOf = words.playerWordsOf as (lang: string, game?: Game) => PlayerWords | null;

/** koKR's particles that take one form after a consonant and another after a vowel, as [after a consonant, after a vowel]. */
export const PARTICLE_PAIRS = words.PARTICLE_PAIRS as readonly (readonly string[])[];
