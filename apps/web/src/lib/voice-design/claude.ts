/**
 * Claude, the second opinion in What's different. It cannot hear, so it reads a picture of the
 * three clips (spectrograms, pitch, long-term spectra) and their measurements.
 *
 * Reached with the caller's own Anthropic key. `fetchImpl` is injectable so no test spends anything.
 */
import Anthropic from "@anthropic-ai/sdk";

import { DRAFTING_RULES, parseAspects, REFERENCE_RULE, targetName, targetRule, text, WEIGHTS, type Against, type Difference } from "./judging";

export const CLAUDE_MODEL = "claude-opus-5-5";

export type ClaudeOptions = { fetchImpl?: typeof globalThis.fetch; baseURL?: string };

/**
 * nginx and the route give /api/voices/ 300 s, and measuring and drawing take up to 120 s first.
 * One attempt, no retry: a retried call past the request's end bills the key for an answer nobody sees.
 */
const CLAUDE_TIMEOUT_MS = 150_000;

function client(apiKey: string, options: ClaudeOptions, timeout = CLAUDE_TIMEOUT_MS): Anthropic {
  return new Anthropic({ apiKey, fetch: options.fetchImpl, baseURL: options.baseURL, maxRetries: 0, timeout });
}

/** Listing the models is free, so a key is checked before it is stored. */
export async function verifyAnthropicKey(key: string, options: ClaudeOptions = {}): Promise<{ tier: null }> {
  try {
    await client(key, options, 10_000).models.list({ limit: 1 });
  } catch (error) {
    if (error instanceof Anthropic.APIError) throw new Error(`checking the Anthropic key failed (${error.status ?? "no answer"}): ${error.message.slice(0, 300)}`);
    throw error;
  }
  return { tier: null };
}

export type ClaudeDifference = Difference & { fixes: string[] };

type ClaudeDifferenceInput = {
  slot: string;
  version: number;
  /** The line as sent to the designed voice. */
  text: string;
  archetype: string;
  prompt: string;
  /** The reviewers' own notes on the version, oldest first. */
  notes: string[];
  /** evidenceTable's output; "" when nothing was measured. */
  numbers: string;
  /** The PNG; null when the site could not draw it. */
  image: Buffer | null;
  /** What is compared with, when not the live take: an earlier take, or the game reference saying the same words. */
  take?: Against;
};

function recordings(take?: Against): string {
  if (take === "reference") {
    return `You cannot hear audio. You read a picture and measurements of two recordings saying the same words:
1. the game reference: the original game voice for this kind of character (game audio is pitch-shifted and processed; the picture shows each recording whole),
2. the same words in the designed version under review.
${REFERENCE_RULE}`;
  }
  const target = targetName(take);
  const second =
    take === undefined
      ? "the live take: one line as players hear it now"
      : `${target}: an earlier take of one line, which the reviewer picked as the target, not what players hear now (the picture labels it "live take")`;
  return `You cannot hear audio. You read a picture and measurements of three recordings:
1. the game reference: the original game voice for this kind of character (inspiration only; game audio is pitch-shifted and processed; the picture shows its first 7 seconds),
2. ${second},
3. the same line in the designed version under review.
${targetRule(target)}`;
}

export function claudeSystem(take?: Against): string {
  const target = targetName(take);
  const vsReference = take === "reference";
  // Against the game reference, its recording quality is the game's processing, which the version must not copy.
  const quality = vsReference ? "" : ", recording quality";
  const reference = vsReference ? `, and reference always ""` : `, and how the reference is only where it explains ${target} ("" otherwise)`;
  return `You are the acoustic analyst on a voice design team. The team designs ElevenLabs voices for World of Warcraft NPC types and compares them with what players hear now.
${recordings(take)}
The picture has one row per recording, in that order: a mel spectrogram 0-8 kHz with the pitch track in cyan. The last row overlays their long-term average spectra, in dB normalised to each one's peak, on a log frequency axis from 60 Hz to 10 kHz.

How to read the evidence:
- Lower F1/F2/F3 mean a bigger body and rounder vowels ("round", "boomy", "mooey" for tauren); higher means smaller and thinner.
- Weak energy under 150 Hz in the long-term spectrum means no chest.
- A bump at 2.5-3 kHz means a nasal twang ("cartoony").
- A steep loss above 4-5 kHz means muffled, "bad quality".
- High H1-H2 means breathy, airy; low means clean, pressed.
- Low HNR and harmonics that dissolve in the spectrogram mean rasp, growl, undead.
- F0 and voiced segments per second are pitch and pace; the duration ratio is pace on the same text.
- Cadence and phrasing: pauses per second and their mean length, and the gaps in the spectrogram. Few, long pauses are measured or ponderous; none is run-on.
- Intonation: pitch movement in semitones (low is monotone, high is sing-song) and phrase ends (below 0 falls, above 0 rises, like a question). Check them against the cyan line's shape.
- Emphasis: the loudness swing while speaking, and where the spectrogram brightens and the pitch peaks.
- Compare the columns with each other rather than reading absolute values. Say by how much: Hz, dB, a ratio.
- Pitch tracking fails on growled voices. Where the cyan line breaks up or jumps, trust the spectrogram.

What you cannot judge: accent, pronunciation, emotional tone, persona and delivery style need ears. Do not guess them. Where one bears on the reviewers' notes, name it as an aspect whose live, new and reference are "needs listening; Gemini's call". Spend your answer on what the evidence shows: pitch, body, chest, nasality, breathiness, roughness, brightness${quality}, pace, cadence, intonation and emphasis.

Findings from earlier reviews, as examples of the precision wanted:
- scourge-male-standard v2: F0 136 vs 89 Hz, 1-4 kHz 10-15 dB louder, H1-H2 5.8 vs 13.2 dB (clean and pressed vs breathy and raspy): "an articulate elf, not undead".
- tauren-female-shaman v2: F0 167 vs 129 Hz, F1 636 vs 481 Hz, 10-15 dB less under 150 Hz, 15 dB less above 4 kHz: "small, thin, muffled, not round".
- orc-male-shady v3: 15 dB more at 2.5-3 kHz than both the reference and the live take: "a cartoony twang".

Return:
- summary: one or two sentences, the differences that matter most, with numbers.
- note: the difference that matters most, as an observation of how the designed version departs from ${target}, not as a wish. Under 80 characters, lowercase, no full stop ("higher and thinner than ${target}, no chest").
- wish: the same point said as what the next version should do to come closer to ${target} ("lower, rounder, more chest"). Under 80 characters, lowercase, no full stop.
- aspects: one per aspect that differs (pitch, pace, cadence, intonation, emphasis, body and resonance, chest, nasality, breathiness, roughness, brightness${quality}...): how ${target} is (in live), how the designed version is (in new)${reference}. Concrete, with numbers. Say how much each matters for directing this character (high, medium or low), and order them from the one that matters most.
- fixes: one to four concrete changes to the version's Voice Design prompt: which words to remove and which to add. They must keep these rules:
${DRAFTING_RULES.replace(/^/gm, "  ")}
The reviewers' notes say what they want. Point out the evidence that bears on them.`;
}

export const CLAUDE_SYSTEM = claudeSystem();

export function buildClaudeDifferenceText(input: Omit<ClaudeDifferenceInput, "image"> & { hasImage: boolean }): string {
  const v = `v${input.version}`;
  return `Slot: ${input.slot} (who uses it: ${input.archetype || "(unknown)"}). Version under review: ${v}.
The line, as sent to ${v} (square-bracketed words are performance directions, not speech): "${input.text}"
${v}'s Voice Design prompt: "${input.prompt}"
Reviewers' notes on ${v}, oldest first: ${input.notes.length > 0 ? JSON.stringify(input.notes) : "(none yet)"}
${input.hasImage ? "The picture is above." : "No picture this time: the measurements alone."}
${input.numbers ? `Measurements (openSMILE eGeMAPS means over each recording, and the site's s-level, room and level):\n${input.numbers}` : "No measurements this time: the picture alone."}
How does ${v} depart from ${targetName(input.take)}, the target?`;
}

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    note: { type: "string" },
    wish: { type: "string" },
    aspects: {
      type: "array",
      items: {
        type: "object",
        properties: {
          aspect: { type: "string" },
          live: { type: "string" },
          new: { type: "string" },
          reference: { type: "string" },
          matters: { type: "string", enum: [...WEIGHTS] },
        },
        required: ["aspect", "live", "new", "reference", "matters"],
        additionalProperties: false,
      },
    },
    fixes: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "note", "wish", "aspects", "fixes"],
  additionalProperties: false,
};

/** A fenced answer is read too. */
export function parseJsonAnswer(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, "")) as Record<string, unknown> | null;
  } catch {
    throw new Error(`Claude did not answer in JSON: ${raw.slice(0, 200)}`);
  }
}

/** One structured answer from Claude, as text for the caller's parser. */
export async function askClaudeJson(input: {
  apiKey: string;
  system: string;
  schema: Record<string, unknown>;
  effort: "low" | "medium" | "high";
  content: string | Anthropic.Beta.BetaContentBlockParam[];
  declined: string;
} & ClaudeOptions): Promise<string> {
  const response = await client(input.apiKey, input).beta.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 16_000,
    // A refusal falls back to the model Anthropic picks for its category instead of failing the press.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: input.system,
    output_config: { effort: input.effort, format: { type: "json_schema", schema: input.schema } },
    messages: [{ role: "user", content: input.content }],
  });
  if (response.stop_reason === "refusal") throw new Error(input.declined);
  if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off");
  return response.content.map((block) => (block.type === "text" ? block.text : "")).join("");
}

/** Malformed aspects and fixes are dropped. */
export function parseClaudeDifference(raw: string): ClaudeDifference {
  const answer = parseJsonAnswer(raw);
  if (!text(answer?.summary)) throw new Error("Claude returned no summary of the difference");
  const aspects = parseAspects(answer!.aspects);
  return {
    summary: text(answer!.summary),
    note: text(answer!.note),
    wish: text(answer!.wish),
    aspects,
    fixes: Array.isArray(answer!.fixes) ? (answer!.fixes as unknown[]).map(text).filter(Boolean) : [],
  };
}

export async function describeDifferenceClaude(input: ClaudeDifferenceInput & { apiKey: string } & ClaudeOptions): Promise<ClaudeDifference> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.image) content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: input.image.toString("base64") } });
  content.push({ type: "text", text: buildClaudeDifferenceText({ ...input, hasImage: input.image !== null }) });

  return parseClaudeDifference(
    await askClaudeJson({ ...input, system: claudeSystem(input.take), schema: SCHEMA, effort: "high", content, declined: "Claude declined to compare these takes" }),
  );
}
