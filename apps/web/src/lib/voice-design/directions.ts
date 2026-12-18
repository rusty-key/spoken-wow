/**
 * Stage directions: a version's line voiced again with audio tags Gemini wrote from the line's
 * original, so the designed voice gets the delivery the plain take reads flat. The original is the
 * game clip for the reference text, and the live take (or the take picked to compare with) for a
 * sample line. The directions are not kept; the directed take is, beside the plain one.
 */
import "server-only";

import type { CorpusLine } from "@/lib/corpus";
import { AUDIO_TAG_MODELS, performsAudioTags } from "@/lib/generation/config";
import type { ElevenLabsSettings } from "@/lib/generation/preference";
import { readPreference } from "@/lib/generation/preference";
import { elevenLabsSpeaker } from "@/lib/generation/speakers/elevenlabs";
import type { Spoken } from "@/lib/generation/speakers/speaker";
import type { Lang } from "@/lib/lang";

import { DesignError } from "./access";
import { gameClip } from "./analyse";
import { keepDesignAudio } from "./audio";
import { found, holderRefusal } from "./design";
import { sameWords } from "./directions-text";
import { writeDirections } from "./gemini";
import { withDesignLock } from "./lock";
import { readSampleSettings, withOverride, type SampleSettings } from "./sample-settings";
import { corpusLine, lineTake } from "./sources";
import { readDesign, replaceDirectedTake } from "./store";
import type { Design, DirectionTarget, Directions } from "./types";

export type DirectionsDeps = {
  read: (lang: Lang, id: string) => Promise<Design | null>;
  line: (lang: Lang, lineId: string) => Promise<CorpusLine | null>;
  take: (line: CorpusLine, lang: Lang, version?: number) => Promise<Buffer | null>;
  reference: (slot: string, lang: Lang) => Promise<Buffer | null>;
  write: typeof writeDirections;
  settings: (userId: string, lang: Lang) => Promise<ElevenLabsSettings>;
  override: (lang: Lang, slot: string) => Promise<SampleSettings | null>;
  speak: (input: { text: string; voiceId: string; lang: Lang; apiKey: string; settings: ElevenLabsSettings }) => Promise<Spoken>;
  keepAudio: (data: Buffer, lang: Lang) => Promise<string>;
  replace: typeof replaceDirectedTake;
  lock: <T>(id: string, work: () => Promise<T>) => Promise<T>;
};

const LIVE: DirectionsDeps = {
  read: readDesign,
  line: corpusLine,
  take: lineTake,
  reference: gameClip,
  write: writeDirections,
  settings: async (userId, lang) => (await readPreference(userId, lang)).elevenlabs,
  override: readSampleSettings,
  speak: ({ text, voiceId, lang, apiKey, settings }) =>
    elevenLabsSpeaker({ apiKey, settings }).speak({ turns: [{ text, voiceId }], lang, seed: null, dialogue: false }),
  keepAudio: keepDesignAudio,
  replace: replaceDirectedTake,
  lock: withDesignLock,
};

/** The most a directed line may grow past its take's text: tags, not a speech. */
const MAX_GROWTH = 400;

/** The version's take of the line, which the directions are written into and must keep the words of. */
function takeOf(design: Design, target: DirectionTarget): { text: string; lineId: string | null } {
  if (target === "reference") {
    if (!design.referenceSample) throw new DesignError(`v${design.version} has not voiced the reference text yet`, 409);
    return { text: design.referenceSample.text, lineId: null };
  }
  const sample = design.samples.find((s) => s.position === target);
  if (!sample) throw new DesignError(`v${design.version} has no sample line ${target + 1}`, 404);
  return { text: sample.text, lineId: sample.lineId };
}

export async function directionsFor(
  input: { lang: Lang; id: string; target: DirectionTarget; take?: number; apiKey: string },
  deps: DirectionsDeps = LIVE,
): Promise<Directions> {
  const design = await found(deps.read, input.lang, input.id);
  const { text, lineId } = takeOf(design, input.target);
  if (lineId === null) {
    const audio = await deps.reference(design.slot, input.lang);
    if (!audio) throw new DesignError(`${design.slot} has no game clip on the site to write directions from`, 409);
    return deps.write({ apiKey: input.apiKey, slot: design.slot, text, original: "a clip of the original game voice saying this line", audio });
  }
  const line = await deps.line(input.lang, lineId);
  if (!line) throw new DesignError(`${lineId} is no longer in the corpus`, 409);
  const audio = await deps.take(line, input.lang, input.take);
  if (!audio) {
    throw new DesignError(input.take === undefined ? `${lineId} has no live take to write directions from` : `v${input.take} of ${lineId} is not in the archive`, 409);
  }
  const original = input.take === undefined ? "the take of this line players hear in the game now" : `take ${input.take} of this line, the one the reviewer wants to match`;
  return deps.write({ apiKey: input.apiKey, slot: design.slot, text, original, audio });
}

/** The holder alone, on their own key, as every voicing of a version is. */
export async function voiceDirected(
  input: { lang: Lang; id: string; target: DirectionTarget; text: string; userId: string; apiKey: string },
  deps: DirectionsDeps = LIVE,
): Promise<Design> {
  return deps.lock(input.id, async () => {
    const design = await found(deps.read, input.lang, input.id);
    const refused = holderRefusal(design, input.userId);
    if (refused) throw new DesignError(refused, 403);
    const take = takeOf(design, input.target);
    const text = input.text.trim();
    // narration.ts splits speech from stage directions on angle brackets.
    if (/[<>]/.test(text)) throw new DesignError("the directed line must not contain an angle bracket", 400);
    if (!sameWords(text, take.text)) throw new DesignError("the directed line must say the same words as the take, with only tags and punctuation changed", 400);
    if (text.length > take.text.length + MAX_GROWTH) throw new DesignError(`the directions add more than ${MAX_GROWTH} characters`, 400);
    const [own, override] = await Promise.all([deps.settings(input.userId, input.lang), deps.override(input.lang, design.slot)]);
    const settings = withOverride(own, override);
    // Any other model reads the tags aloud.
    if (!performsAudioTags(settings.modelId)) {
      throw new DesignError(`stage directions need ${AUDIO_TAG_MODELS.join(" or ")}, and ${design.slot}'s lines are voiced with ${settings.modelId}`, 409);
    }
    const spoken = await deps.speak({ text, voiceId: design.voiceId!, lang: input.lang, apiKey: input.apiKey, settings });
    if (!spoken.ok) throw new Error(`voicing the directed line: ${spoken.failure.message}`);
    const sha256 = await deps.keepAudio(spoken.audio, input.lang);
    await deps.replace(input.lang, input.id, input.target, { sha256, lineId: take.lineId, text, characters: text.length, credits: spoken.credits });
    return (await deps.read(input.lang, input.id))!;
  });
}
