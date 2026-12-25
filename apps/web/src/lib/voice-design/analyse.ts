/**
 * Analyse: a race-gender's flavors, or a genderless type's, heard blind by Gemini beside openSMILE's measurements.
 *
 * Only game audio already on the site goes out, and only to Gemini and the local helper: never to
 * ElevenLabs, which receives nothing but text.
 */
import "server-only";

import type { Lang } from "@/lib/lang";
import { corpus } from "@/lib/quests/catalogue";
import { cloneName } from "@/lib/voices/clone-name";
import { cutClip, readReference, readReferenceAudio } from "@/lib/voices/references";
import { listSamples, withSampleFiles } from "@/lib/voices/samples";
import { slots, type VoiceSlot } from "@/lib/voices/slots";

import { DesignError } from "./access";
import { blindLabels, buildPrompt, compareBlind, GEMINI_MODEL } from "./gemini";
import { slotGroups, type SlotGroup } from "./groups";
import { slotNpcs } from "./lines";
import { measureAudio } from "./measure";
import { saveAnalysis, type NewAnalysis } from "./store";
import type { Analysis, GeminiResult, GeminiVoice, Measures } from "./types";

/** Past thirty seconds of barks a comparison hears nothing new, and only costs upload time. */
const CLIP_SECONDS = 30;

export type AnalyseDeps = {
  groupIn: (lang: Lang, group: string) => Promise<(SlotGroup & { slots: { name: string }[] }) | null>;
  gameClip: (slot: string, lang: Lang) => Promise<Buffer | null>;
  npcsOf: (slot: string, lang: Lang) => Promise<string[]>;
  measure: (clips: Buffer[]) => Promise<(Measures | null)[] | null>;
  compare: (input: { apiKey: string; prompt: string; clips: { label: string; audio: Buffer }[] }) => Promise<GeminiResult>;
  save: (input: NewAnalysis) => Promise<Analysis>;
  random: () => number;
};

/** The slot's fish.audio reference window, with the clipHash naming it and its transcript together. */
export async function storedReferenceClip(slot: string, lang: Lang): Promise<{ audio: Buffer; clipHash: string; updatedAt: string } | null> {
  const reference = await readReference(slot, lang);
  if (!reference) return null;
  const audio = await readReferenceAudio(slot, lang, reference.sha256);
  return audio && { audio, clipHash: reference.clipHash, updatedAt: reference.updatedAt };
}

/** The slot's fish.audio reference window if it has one, else the first 30 seconds of its first clip. */
export async function gameClip(slot: string, lang: Lang): Promise<Buffer | null> {
  const stored = await storedReferenceClip(slot, lang);
  if (stored) return stored.audio;
  const clone = cloneName(slot, lang);
  const [first] = await listSamples(clone);
  if (!first) return null;
  return withSampleFiles(clone, [first.file], ([file]) => cutClip(file, 0, CLIP_SECONDS));
}

export const LIVE: AnalyseDeps = {
  groupIn: async (lang, group) => slotGroups(await slots(lang)).find((found) => found.group === group) ?? null,
  gameClip,
  npcsOf: async (slot, lang) => slotNpcs((await corpus(lang)).lines, slot),
  measure: (clips) => measureAudio(clips),
  compare: (input) => compareBlind(input),
  save: saveAnalysis,
  random: Math.random,
};

export async function analyseGroup(
  input: { lang: Lang; group: string; userId: string; apiKey: string },
  deps: AnalyseDeps = LIVE,
): Promise<{ analysis: Analysis; missing: string[] }> {
  const { lang, group } = input;
  const family = await deps.groupIn(lang, group);
  if (!family) throw new DesignError(`no voice group ${group}`, 404);
  const members = family.slots.map((slot) => slot.name);
  const found = await Promise.all(members.map(async (slot) => ({ slot, audio: await deps.gameClip(slot, lang) })));
  const heard = found.filter((entry): entry is { slot: string; audio: Buffer } => entry.audio !== null);
  const missing = found.filter((entry) => entry.audio === null).map((entry) => entry.slot);
  if (heard.length < 2) {
    throw new DesignError(`a comparison needs two flavors with reference clips; ${group} has ${heard.length}`);
  }

  const labels = blindLabels(heard.map((entry) => entry.slot), deps.random);
  const order = Object.entries(labels);
  const audioOf = new Map(heard.map((entry) => [entry.slot, entry.audio]));
  const clips = order.map(([label, slot]) => ({ label, audio: audioOf.get(slot)! }));

  const [measured, npcs] = await Promise.all([
    deps.measure(clips.map((clip) => clip.audio)),
    Promise.all(order.map(([, slot]) => deps.npcsOf(slot, lang))),
  ]);
  const measurements = measured
    ? Object.fromEntries(order.flatMap(([label], i) => (measured[i] ? [[label, measured[i]!]] : [])))
    : null;

  const prompt = buildPrompt({
    race: family.race,
    gender: family.gender,
    flavors: order.map(([label], i) => ({ label, npcs: npcs[i], measures: measurements?.[label] ?? null })),
  });
  const result = await deps.compare({ apiKey: input.apiKey, prompt, clips });
  const analysis = await deps.save({ lang, group, labels, result, measurements, model: GEMINI_MODEL, userId: input.userId });
  return { analysis, missing };
}

export type DraftDeps = Pick<AnalyseDeps, "gameClip" | "npcsOf" | "measure" | "compare"> & {
  slotIn: (lang: Lang, slot: string) => Promise<VoiceSlot | null>;
};

export const LIVE_DRAFT: DraftDeps = {
  ...LIVE,
  slotIn: async (lang, slot) => (await slots(lang)).find((found) => found.name === slot) ?? null,
};

/**
 * A first version's prompt and preview text, from Gemini hearing the slot's reference clip alone:
 * a race with one flavor has nothing to compare blind. Nothing is stored until Design is pressed.
 */
export async function draftFromClip(
  input: { lang: Lang; slot: string; apiKey: string },
  deps: DraftDeps = LIVE_DRAFT,
): Promise<GeminiVoice> {
  const { lang, slot } = input;
  const found = await deps.slotIn(lang, slot);
  if (!found) throw new DesignError(`no voice slot ${slot}`, 404);
  const audio = await deps.gameClip(slot, lang);
  if (!audio) throw new DesignError(`${slot} has no reference clip`);
  const [measured, npcs] = await Promise.all([deps.measure([audio]), deps.npcsOf(slot, lang)]);
  const prompt = buildPrompt({ race: found.race, gender: found.gender, flavors: [{ label: "A", npcs, measures: measured?.[0] ?? null }] });
  const result = await deps.compare({ apiKey: input.apiKey, prompt, clips: [{ label: "A", audio }] });
  return result.voices.A;
}
