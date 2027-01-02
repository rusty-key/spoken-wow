/**
 * Reading voice/generation.json and voice/pronunciation.json off disk.
 *
 * Kept apart from config.ts so the settings form can import the shapes without dragging
 * node:fs into the browser bundle. Both ship inside the release, so they cannot change under
 * a running server without a deploy - which replaces the process - and are therefore read
 * once and memoised.
 *
 * There is deliberately no lexicon here. It lives in the pronunciation_lexicon row, seeded
 * once by migration 0008 and edited from the web UI after that. A file on disk could only be
 * a stale snapshot competing with the live data, which is why there is not one.
 */
import fs from "node:fs";
import path from "node:path";

import { VOICE_CONFIG_DIR } from "@/lib/paths";

import type { Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { speakQuestTokens } from "@/lib/player-words";

import { FALLBACK, fromFileShape, type GenerationConfig } from "./config";
import { directionFor, hasPreviouslyLiteralMarker, segmentDirection, segments, slotOf, type Segment } from "./narration";
import { endsPartWithColon } from "./fish-tts";
import { applyPronunciation } from "./pronunciation";
import { layoutOf, type Layout } from "./layout";
import type { TakeProvider } from "./providers";
import { SHAPE } from "./speakers/shape";
import { spokenHash } from "./spoken-hash";

export function generationPath(dir: string = VOICE_CONFIG_DIR): string {
  return path.join(dir, "generation.json");
}

export function pronunciationPath(dir: string = VOICE_CONFIG_DIR): string {
  return path.join(dir, "pronunciation.json");
}

export function readGenerationFile(dir: string = VOICE_CONFIG_DIR): GenerationConfig {
  try {
    return fromFileShape(JSON.parse(fs.readFileSync(generationPath(dir), "utf8")));
  } catch (error) {
    console.warn(`could not read ${generationPath(dir)}, using built-in defaults:`, error);
    return FALLBACK;
  }
}

/**
 * Pronunciation rules: regex source -> replacement.
 *
 * Absent or unreadable means no rules. There is no built-in fallback because losing them
 * only costs pronunciation quality, whereas inlining a copy of data the Python side owns
 * would be a second place for it to drift.
 */
export function readPronunciationFile(dir: string = VOICE_CONFIG_DIR): Record<string, string> {
  try {
    const raw = JSON.parse(fs.readFileSync(pronunciationPath(dir), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw as Record<string, unknown>).filter(
        ([, value]) => typeof value === "string",
      ) as [string, string][],
    );
  } catch (error) {
    console.warn(`could not read ${pronunciationPath(dir)}, no rules applied:`, error);
    return {};
  }
}

export type FileDefaults = {
  config: GenerationConfig;
  rules: Record<string, string>;
};

const defaultsKey = Symbol.for("wow-voiceover.generation-defaults");
type Holder = { [defaultsKey]?: FileDefaults };

export function fileDefaults(): FileDefaults {
  const holder = globalThis as Holder;
  if (!holder[defaultsKey]) {
    holder[defaultsKey] = {
      config: readGenerationFile(),
      rules: readPronunciationFile(),
    };
  }
  return holder[defaultsKey]!;
}

/**
 * The committed pronunciation rules applied to a line, in the language it is spoken in.
 *
 * English only: the rules are English spellings of English words. Another language is
 * spoken with its own lexicon, through its dictionary, and nothing is rewritten before the
 * request. One function so that regenerating, and the staleness and dirt checks that must
 * reproduce exactly what regenerating sent, cannot disagree about it.
 */
export function committedPronunciation(text: string, lang: Lang): string {
  return lang === BASE_LANG ? applyPronunciation(text, fileDefaults().rules) : text;
}

/**
 * A quest line's text as it goes to the provider, before the provider's own shaping: a
 * translation's $N/$C/$R spoken as its language's words (player-words.ts), then the committed
 * rules. The same one function for the reason committedPronunciation is: regenerating hashes
 * this, and the staleness and dirt checks must arrive at the identical string.
 */
export function sentText(
  text: string,
  lang: Lang,
  playerGender: "m" | "f" | null,
  game?: Game,
): string {
  return committedPronunciation(speakQuestTokens(text, lang, playerGender, game), lang);
}

/**
 * A quest line speaking `text` in `layout` is sent it: sentText, then the layout's shaping
 * with the line's voice's direction and its file's NPC direction. Regenerating hashes this into
 * the take, and the staleness check and an override's spoken hashes must arrive at the
 * identical string.
 */
export function shapedText(
  text: string,
  lang: Lang,
  line: { voice: string; playerGender: "m" | "f" | null; game?: Game },
  layout: Layout,
  raceTags: Record<string, string>,
  npc: string | undefined,
): string {
  return SHAPE[layout](sentText(text, lang, line.playerGender, line.game), directionFor(line.voice, raceTags), {
    raceTags,
    npc,
  });
}

/** What a line no NPC speaks, a bark or a story's, sends to its voice in `layout`. */
export function spokenFor(
  line: { text: string; voice: string | null },
  lang: Lang,
  layout: Layout,
  raceTags: Record<string, string>,
): string {
  return shapedText(line.text, lang, { voice: line.voice ?? "", playerGender: null }, layout, raceTags, undefined);
}

/**
 * Whether a take says what its own generator would be sent for the line now. Another generator's
 * text must not count: VoiceStudio is sent no cues, so a line given a [sighs] would still match.
 */
export function saysNow(
  take: { provider: TakeProvider; modelId: string | null; spokenHash: string | null },
  line: { text: string; voice: string | null },
  lang: Lang,
  raceTags: Record<string, string>,
): boolean {
  const layout = layoutOf(take.provider, take.modelId);
  return layout !== "import" && spokenHash(spokenFor(line, lang, layout, raceTags)) === take.spokenHash;
}

/**
 * Added to the hash of a fish.audio line of several voices. A take spoken with speaker tags has
 * a sob or a moan where the voice changes and the same text as a clean one, so only this tells
 * the two apart. Changing it marks every such take outdated.
 */
const FISH_LAYOUT = "\u0000fish:one-voice-per-request";

/**
 * Added to the hash of a fish.audio line with a request ending in a colon. A take made while the
 * colon was still sent may have words nobody wrote, and its text matches one made since.
 * Changing it marks every such take outdated.
 */
const FISH_CLOSING_COLON = "\u0000fish:closing-colon-sent-as-stop";

// Parsing the marker changes who speaks even when the shaped text stays identical.
const VOICE_SLOT_MARKERS = "\u0000voice:all-slot-names";

export type DirectedTurn = Segment & { slot: string; instructions: string | undefined };

/**
 * The turns a line is spoken as. Regenerating sends these and VoiceStudio's hash covers them,
 * so the two cannot drift: its directions travel in a request field, not in the text.
 */
export function directedTurns(
  shaped: string,
  voice: string,
  raceTags: Record<string, string>,
  npc: string | undefined,
): DirectedTurn[] {
  return segments(shaped).map((part) => ({
    ...part,
    slot: slotOf(part, voice),
    instructions: segmentDirection(part, voice, raceTags, npc),
  }));
}

/**
 * The hash a quests take of `shaped` records. Regenerating, the staleness check and an
 * override's spoken hashes must all arrive at the same one.
 */
export function takeHash(
  shaped: string,
  layout: Layout,
  voice: string,
  raceTags: Record<string, string>,
  npc: string | undefined,
): string {
  if (layout === "voicestudio") {
    const turns = directedTurns(shaped, voice, raceTags, npc).map(({ speaker, slot, text, instructions }) => ({
      speaker,
      voice: slot,
      text,
      instructions: instructions ?? null,
    }));
    return spokenHash(JSON.stringify(turns));
  }
  const markerLayout = hasPreviouslyLiteralMarker(shaped) ? VOICE_SLOT_MARKERS : "";
  // fish-s3 sends a change of voice as requests of their own, with no speaker tags to sob at.
  if (layout !== "fish") return spokenHash(shaped + markerLayout);
  // A line of one voice was always sent bare, so its takes never had the sound.
  const parts = segments(shaped).map((part) => ({ text: part.text, speaker: slotOf(part, voice) }));
  const several = new Set(parts.map((part) => part.speaker)).size > 1;
  // Segments, not the shaped text: a line that is only a stage direction is sent without its
  // brackets, so its request can end in a colon the shaped text hides.
  return spokenHash(
    shaped + markerLayout + (several ? FISH_LAYOUT : "") + (endsPartWithColon(parts) ? FISH_CLOSING_COLON : ""),
  );
}
