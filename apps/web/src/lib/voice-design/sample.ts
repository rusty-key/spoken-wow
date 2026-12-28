/**
 * Sample: 10 to 15 words of three corpus lines in a designed voice, made the way regeneration would make them for
 * the caller (their ElevenLabs settings, the language's accent tags and shaping), so a version is
 * judged by what it would really sound like. Kept beside the version, never committed as takes.
 */
import "server-only";

import type { CorpusLine } from "@/lib/corpus";
import { shapedText } from "@/lib/generation/files";
import { sentVoiceSettings } from "@/lib/generation/config";
import { withoutDirectionFor } from "@/lib/generation/narration";
import { npcDirections } from "@/lib/generation/npc-direction";
import { validateDirection } from "@/lib/generation/settings";
import { readPreference, speakingConfig, type ElevenLabsSettings } from "@/lib/generation/preference";
import { elevenLabsSpeaker } from "@/lib/generation/speakers/elevenlabs";
import type { Spoken } from "@/lib/generation/speakers/speaker";
import type { Lang } from "@/lib/lang";
import { corpus } from "@/lib/quests/catalogue";
import { overrideOf } from "@/lib/quests/override";
import { readOverrides } from "@/lib/quests/overrides";
import { audioRelPath } from "@/lib/audio";
import { gameOf } from "@/lib/teams/store";

import { DesignError } from "./access";
import { keepDesignAudio } from "./audio";
import { found, holderRefusal } from "./design";
import { withDesignLock } from "./lock";
import { otherSampleLine, otherSampleLines, sameSampleLine, sameSampleLines, sampleText } from "./lines";
import { readSampleSettings, withOverride, type SampleSettings } from "./sample-settings";
import { listDesigns, readDesign, replaceReferenceSample, replaceSamples } from "./store";
import type { Design, DesignSample } from "./types";
import { listReferences, referenceText } from "@/lib/voices/references";

export type SampleDeps = {
  read: (lang: Lang, id: string) => Promise<Design | null>;
  slotDesigns: (lang: Lang, slot: string) => Promise<Design[]>;
  lines: (lang: Lang) => Promise<readonly CorpusLine[]>;
  /** What the caller's request would send for a line, shaped as regeneration shapes it. */
  shaper: (lang: Lang, settings: ElevenLabsSettings, direction?: SampleDirection) => Promise<(line: CorpusLine) => string>;
  settings: (userId: string, lang: Lang) => Promise<ElevenLabsSettings>;
  override: (lang: Lang, slot: string) => Promise<SampleSettings | null>;
  speak: (input: { text: string; voiceId: string; lang: Lang; apiKey: string; settings: ElevenLabsSettings }) => Promise<Spoken>;
  keepAudio: (data: Buffer, lang: Lang) => Promise<string>;
  replace: typeof replaceSamples;
  reference: (slot: string, lang: Lang) => Promise<{ transcript: string; clipHash: string } | null>;
  /** The transcript as the caller's request would send it. */
  shapeReference: (lang: Lang, settings: ElevenLabsSettings, slot: string, text: string, direction?: SampleDirection) => Promise<string>;
  replaceReference: typeof replaceReferenceSample;
  lock: <T>(id: string, work: () => Promise<T>) => Promise<T>;
};

/** A stored, bracketed direction, or null for none. */
export type SampleDirection = string | null;

/** A request's direction: absent leaves the slot's own, empty asks for none. Throws SettingsError. */
export function sampleDirectionOf(value: unknown): SampleDirection | undefined {
  if (typeof value !== "string") return undefined;
  const typed = value.trim();
  return typed ? validateDirection(typed, "direction") : null;
}

/**
 * The accent tags and NPC direction a sample line is shaped with. Without `direction`, the slot's
 * own from the voices page, as regeneration sends it. With one, it stands in for the slot's own,
 * so the page can start from the accent and drop it to hear the voice clean.
 */
export function sampleDirections(
  voice: string,
  raceTags: Record<string, string>,
  npc: string | undefined,
  direction: SampleDirection | undefined,
): { raceTags: Record<string, string>; npc: string | undefined } {
  if (direction === undefined) return { raceTags, npc };
  return { raceTags: withoutDirectionFor(voice, raceTags), npc: [direction, npc].filter(Boolean).join(" ") || undefined };
}

async function shaper(lang: Lang, settings: ElevenLabsSettings, direction?: SampleDirection): Promise<(line: CorpusLine) => string> {
  const [config, overrides, npcDirectionOf] = await Promise.all([speakingConfig(settings, lang), readOverrides(lang), npcDirections(lang)]);
  return (line) => {
    const source = sampleText(overrideOf(overrides, audioRelPath(line))?.text ?? line.text);
    const { raceTags, npc } = sampleDirections(line.voice, config.raceTags, npcDirectionOf(line), direction);
    return shapedText(source, lang, line, "elevenlabs", raceTags, npc);
  };
}

async function shapeReference(lang: Lang, settings: ElevenLabsSettings, slot: string, text: string, direction?: SampleDirection): Promise<string> {
  const config = await speakingConfig(settings, lang);
  const { raceTags, npc } = sampleDirections(slot, config.raceTags, undefined, direction);
  return shapedText(text, lang, { voice: slot, playerGender: null, game: await gameOf(lang) }, "elevenlabs", raceTags, npc);
}

/** What every voicing of a version's line reads and calls, so a directed take is voiced as a sample is. */
export type VoicingDeps = Pick<SampleDeps, "read" | "settings" | "override" | "speak" | "keepAudio" | "lock">;

export const VOICING: VoicingDeps = {
  read: readDesign,
  settings: async (userId, lang) => (await readPreference(userId, lang)).elevenlabs,
  override: readSampleSettings,
  speak: ({ text, voiceId, lang, apiKey, settings }) =>
    elevenLabsSpeaker({ apiKey, settings }).speak({ turns: [{ text, voiceId }], lang, dialogue: false }),
  keepAudio: keepDesignAudio,
  lock: withDesignLock,
};

const LIVE: SampleDeps = {
  ...VOICING,
  slotDesigns: listDesigns,
  lines: async (lang) => (await corpus(lang)).lines,
  shaper,
  replace: replaceSamples,
  reference: async (slot, lang) => {
    const reference = (await listReferences(lang)).get(slot);
    const transcript = referenceText(reference);
    return reference && transcript ? { transcript, clipHash: reference.clipHash } : null;
  },
  shapeReference,
  replaceReference: replaceReferenceSample,
};

/** `same` voices the lines last voiced again, for a new take; `other` picks different lines. */
export type SampleLines = "same" | "other";

type SampleInput = {
  lang: Lang;
  id: string;
  userId: string;
  apiKey: string;
  lines?: SampleLines;
  /** One line alone, by its position: the others are kept as they are. */
  position?: number;
  /** In place of the slot's own direction from the voices page, in its stored, bracketed form; null for none. */
  direction?: SampleDirection;
};

/** The holder alone, on their own key: the voice is in their account, and nobody spends a teammate's credits. */
export async function sampleDesign(input: SampleInput, deps: SampleDeps = LIVE): Promise<Design> {
  return deps.lock(input.id, () => sampleLocked(input, deps));
}

/**
 * The slot's latest version before `design` that has sample lines, so a new version is heard on the
 * lines the last was judged on. Optional: unreadable, the default lines do.
 */
async function previousVoiced(design: Design, lang: Lang, deps: SampleDeps): Promise<Pick<Design, "samples">> {
  const versions = await deps.slotDesigns(lang, design.slot).catch((error: unknown) => {
    console.warn(`[voice-design] ${design.slot}'s earlier sample lines:`, error);
    return [];
  });
  const earlier = versions.filter((other) => other.version < design.version && other.samples.length > 0);
  return earlier.sort((a, b) => b.version - a.version)[0] ?? { samples: [] };
}

type Chosen = { line: CorpusLine; position: number };

async function allLines(design: Design, corpusLines: readonly CorpusLine[], input: SampleInput, deps: SampleDeps): Promise<Chosen[]> {
  const heard = (design.samples.length > 0 ? design : await previousVoiced(design, input.lang, deps)).samples.map((sample) => sample.lineId);
  // Lines picked by "other" stay for the next "same": a new take of lines just found worth hearing.
  const chosen = input.lines === "other" ? otherSampleLines(corpusLines, design.slot, heard) : sameSampleLines(corpusLines, design.slot, heard);
  if (chosen.length === 0) throw new DesignError(`${design.slot} has no line to sample`, 409);
  return chosen.map((line, position) => ({ line, position }));
}

function oneLine(design: Design, corpusLines: readonly CorpusLine[], position: number, lines: SampleLines = "same"): Chosen[] {
  const old = design.samples.find((sample) => sample.position === position);
  if (!old) throw new DesignError(`v${design.version} has no sample line ${position + 1}`, 400);
  const heard = design.samples.map((sample) => sample.lineId);
  const line = lines === "other" ? otherSampleLine(corpusLines, design.slot, old.lineId, heard) : sameSampleLine(corpusLines, design.slot, old.lineId);
  if (!line) throw new DesignError(lines === "other" ? `${design.slot} has no other line to voice` : `${old.lineId} is no longer one of ${design.slot}'s lines`, 409);
  return [{ line, position }];
}

/** The version, refused to anybody but its voice's holder before anything is spent. */
export async function heldDesign(input: { lang: Lang; id: string; userId: string }, deps: Pick<VoicingDeps, "read">): Promise<Design> {
  const design = await found(deps.read, input.lang, input.id);
  const refused = holderRefusal(design, input.userId);
  if (refused) throw new DesignError(refused, 403);
  return design;
}

export async function settingsFor(
  design: Design,
  input: { lang: Lang; userId: string },
  deps: Pick<VoicingDeps, "settings" | "override">,
): Promise<ElevenLabsSettings> {
  const [own, override] = await Promise.all([deps.settings(input.userId, input.lang), deps.override(input.lang, design.slot)]);
  return withOverride(own, override);
}

async function sampleLocked(input: SampleInput, deps: SampleDeps): Promise<Design> {
  const design = await heldDesign(input, deps);

  const corpusLines = await deps.lines(input.lang);
  const chosen = input.position === undefined ? await allLines(design, corpusLines, input, deps) : oneLine(design, corpusLines, input.position, input.lines);

  const settings = await settingsFor(design, input, deps);
  const shape = await deps.shaper(input.lang, settings, input.direction);
  const voiced = await Promise.all(
    chosen.map(async ({ line, position }): Promise<DesignSample> => {
      const text = shape(line);
      const spoken = await deps.speak({ text, voiceId: design.voiceId!, lang: input.lang, apiKey: input.apiKey, settings });
      if (!spoken.ok) throw new Error(`voicing ${line.lineId}: ${spoken.failure.message}`);
      return {
        position,
        sha256: await deps.keepAudio(spoken.audio, input.lang),
        lineId: line.lineId,
        text,
        npcName: line.npcName,
        characters: text.length,
        credits: spoken.credits,
      };
    }),
  );
  const kept = input.position === undefined ? [] : design.samples.filter((sample) => sample.position !== input.position);
  const samples = [...kept, ...voiced].sort((a, b) => a.position - b.position);
  await deps.replace(input.lang, input.id, samples, { model: settings.modelId, settings: sentVoiceSettings(settings.modelId, settings.voiceSettings) });
  return (await deps.read(input.lang, input.id))!;
}

/**
 * The slot's reference transcript in the version's voice, whole: heard beside the game clip it was
 * cut from, the two say the same words.
 */
export async function sampleReference(input: Omit<SampleInput, "lines" | "position">, deps: SampleDeps = LIVE): Promise<Design> {
  return deps.lock(input.id, async () => {
    const design = await heldDesign(input, deps);
    const [reference, settings] = await Promise.all([deps.reference(design.slot, input.lang), settingsFor(design, input, deps)]);
    if (!reference) throw new DesignError(`${design.slot} has no fish.audio reference, so no reference text`, 409);
    const text = await deps.shapeReference(input.lang, settings, design.slot, reference.transcript, input.direction);
    const spoken = await deps.speak({ text, voiceId: design.voiceId!, lang: input.lang, apiKey: input.apiKey, settings });
    if (!spoken.ok) throw new Error(`voicing the reference text: ${spoken.failure.message}`);
    await deps.replaceReference(input.lang, input.id, {
      sha256: await deps.keepAudio(spoken.audio, input.lang),
      text,
      characters: text.length,
      credits: spoken.credits,
      clipHash: reference.clipHash,
    });
    return (await deps.read(input.lang, input.id))!;
  });
}
