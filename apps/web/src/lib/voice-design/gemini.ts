/**
 * Gemini, which listens to a race-gender's game clips side by side on /voices/design.
 *
 * Reached over REST with the caller's own key, like ElevenLabs. `fetchImpl` is injectable so no
 * test spends anything.
 */
import { setTimeout as wait } from "node:timers/promises";

import { shuffle } from "@/lib/shuffle";
import { failure } from "@/lib/voices/elevenlabs";

import { sameWords } from "./directions-text";
import { DRAFTING_RULES, parseAspects, parseFixes, REFERENCE_RULE, targetName, targetRule, text, type Difference } from "./judging";
import { JUDGE_NAME, VERDICT_PROMPT, type Directions, type GeminiResult, type PlayerNote, type Review } from "./types";

export const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export type GeminiOptions = { fetchImpl?: typeof globalThis.fetch; baseUrl?: string; sleep?: (ms: number) => Promise<void> };

/** Listing the models is free, so a key is checked before it is stored. Gemini has no plans. */
export async function verifyGeminiKey(key: string, options: GeminiOptions = {}): Promise<{ tier: null }> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const response = await fetchImpl(`${options.baseUrl ?? GEMINI_BASE_URL}/models`, {
    headers: { "x-goog-api-key": key },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw await failure(response, "checking the Gemini key");
  return { tier: null };
}

export const GEMINI_MODEL = "gemini-3.1-pro-preview";

/** Three clips of game barks are a few megabytes; Gemini listening to them takes a while. */
const COMPARE_TIMEOUT_MS = 300_000;

/** Letters for the recordings, shuffled, so the order never hints which flavor is which. */
export function blindLabels(slots: readonly string[], random: () => number = Math.random): Record<string, string> {
  return Object.fromEntries(shuffle(slots, random).map((slot, index) => [String.fromCharCode(65 + index), slot]));
}

export type PromptFlavor = { label: string; npcs: string[]; measures: Record<string, number> | null };

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * The flavor names stay out: told "shady", a listener hears shady. Who uses each voice goes in,
 * since the voice must suit them.
 */
export function buildPrompt(input: { race: string; gender: string | null; flavors: PromptFlavor[] }): string {
  const { race, gender } = input;
  const who = `${gender ?? ""} ${race}`.trim();
  const article = /^[aeiou]/.test(who) ? "an" : "a";
  const labels = input.flavors.map((flavor) => flavor.label);
  // One recording has nothing to be compared with: Gemini describes it alone, and ranks nothing.
  const alone = labels.length === 1;
  const users = input.flavors
    .map((flavor) => `- Recording ${flavor.label} is used by: ${flavor.npcs.length > 0 ? flavor.npcs.join(", ") : "(no named characters)"}`)
    .join("\n");
  const measured = input.flavors.filter((flavor) => flavor.measures);
  const measures = measured.length
    ? `\n\nopenSMILE eGeMAPS measurements per recording. Game audio is processed, so ${alone ? "read them as rough rather than absolute" : "compare them with each other rather than reading them as absolute"}:\n${measured
        .map((flavor) => `- ${flavor.label}: ${Object.entries(flavor.measures!).map(([key, value]) => `${key} ${round(value)}`).join(", ")}`)
        .join("\n")}`
    : "";
  const shape = labels.map((label) => `"${label}": {...}`).join(", ");
  const intro = alone
    ? `You are a casting director and voice coach. You will hear one voice recording, ${labels[0]}.
It is one character type from a fantasy video game: ${article} ${who}, several short in-game barks
stitched together.

Describe the voice so a voice designer could recreate the *kind* of voice from text alone
(not clone it).`
    : `You are a casting director and voice coach. You will hear ${labels.length} voice recordings, ${labels.join(", ")}.
Each is one character type from a fantasy video game: ${article} ${who}, several short in-game barks
stitched together. They are different variants of the same ${gender ? "race and gender" : "race"}.

Describe each voice so a voice designer could recreate the *kind* of voice from text alone
(not clone it). Judge relative to the others: what makes each one distinct.`;
  const comparison = alone
    ? ""
    : `,
 "rankings": {
  "deepest_to_highest": ["..."], "roughest_to_smoothest": ["..."],
  "most_to_least_energetic": ["..."], "most_to_least_menacing": ["..."],
  "most_to_least_sly_or_sneaky": ["..."], "most_to_least_authoritative": ["..."]
 },
 "same_actor_guess": "which, if any, sound like the same voice actor, and why"`;
  return `${intro}

Separate the voice itself from post-processing (reverb, pitch shifting, filtering, distortion);
report processing in its own field.

The voice has to suit the characters who use it:
${users}${measures}

For ${alone ? "the" : "each"} recording also write an ElevenLabs Voice Design prompt and a preview text:
- voice_design_prompt: 3-5 sentences: age, gender and race, and the role of the characters above;
  "unmistakably masculine" or "unmistakably feminine"; pitch, timbre and texture; pace, energy and
  attitude, and what the voice is NOT if a word could pull it the wrong way; the accent.
${DRAFTING_RULES}
- preview_text: 100 to 300 characters the character would really say, in their normal register,
  in the style of the game's quest and gossip text. Not a mentor speech unless the character is one.

Return JSON only:
{
 "voices": {
  ${shape.replace(/\{\.\.\.\}/, `{
   "apparent_age": "...",
   "pitch": "...", "timbre": "...", "texture": "(rasp, gravel, breathiness, growl, nasality...)",
   "resonance_and_size": "...",
   "pace_and_rhythm": "...", "energy": "...", "intonation": "...",
   "attitude_persona": "...", "accent_and_articulation": "...",
   "processing": "...",
   "archetype": "one short phrase",
   "voice_design_prompt": "...",
   "preview_text": "..."
  }`)}
 }${comparison}
}`;
}

type Usage = { thoughtsTokenCount?: number; candidatesTokenCount?: number; promptTokenCount?: number };
type Chunk = { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; usageMetadata?: Usage };

/** Gemini answers 429 well before a burst of a few requests; spaced retries get through. */
const RETRY_DELAYS_MS = [2_000, 6_000];
const RETRIED = new Set([429, 500, 502, 503, 504]);

const seconds = (from: number) => `${((Date.now() - from) / 1000).toFixed(1)}s`;

/**
 * The answer read as it streams. A call that runs out of time otherwise leaves nothing to tell a
 * stall from a long think or an answer looping on itself, so each call logs its timing, tokens
 * and finish reason, and a cut-off one also the tail of what had come.
 */
async function readStream(response: Response, started: number): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let pending = "";
  let usage: Usage = {};
  let finish = "none";
  let firstText: string | null = null;
  const facts = () =>
    `headers at ${headersAt}, first text at ${firstText ?? "never"}, finish ${finish}, ` +
    `thinking ${usage.thoughtsTokenCount ?? "?"} tokens, answer ${usage.candidatesTokenCount ?? "?"} tokens, ${text.length} characters`;
  const headersAt = seconds(started);
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      pending += decoder.decode(chunk.value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = JSON.parse(line.slice(5)) as Chunk;
        const candidate = data.candidates?.[0];
        const said = candidate?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
        if (said && firstText === null) firstText = seconds(started);
        text += said;
        if (candidate?.finishReason) finish = candidate.finishReason;
        if (data.usageMetadata) usage = data.usageMetadata;
      }
    }
  } catch (error) {
    console.error(`[gemini] cut off after ${seconds(started)}: ${facts()}; ends ${JSON.stringify(text.slice(-500))}`);
    throw error;
  }
  console.log(`[gemini] answered in ${seconds(started)}: ${facts()}`);
  if (finish !== "STOP") console.error(`[gemini] stopped for ${finish}; ends ${JSON.stringify(text.slice(-500))}`);
  return text;
}

/**
 * One Gemini call answered in JSON. Retried on rate limits and outages, one request at a time.
 * Gemini sometimes wraps the object in an array; the first element is the answer.
 */
export async function generateJson(
  input: { apiKey: string; parts: unknown[] } & GeminiOptions,
): Promise<unknown> {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;
  const sleep = input.sleep ?? ((ms: number) => wait(ms));
  let response: Response | null = null;
  let started = Date.now();
  for (const delay of [...RETRY_DELAYS_MS, null]) {
    started = Date.now();
    try {
      response = await fetchImpl(`${input.baseUrl ?? GEMINI_BASE_URL}/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": input.apiKey },
        body: JSON.stringify({
          contents: [{ parts: input.parts }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(COMPARE_TIMEOUT_MS),
      });
    } catch (error) {
      console.error(`[gemini] no answer started after ${seconds(started)}`);
      throw error;
    }
    if (response.ok || delay === null || !RETRIED.has(response.status)) break;
    console.error(`[gemini] answered ${response.status} after ${seconds(started)}; trying again`);
    await response.body?.cancel();
    await sleep(delay);
  }
  if (!response!.ok) throw await failure(response!, "Gemini");

  const text = await readStream(response!, started);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Gemini did not answer in JSON: ${text.slice(0, 200)}`);
  }
  return Array.isArray(parsed) ? parsed[0] : parsed;
}

const audioPart = (audio: Buffer) => ({ inline_data: { mime_type: "audio/mpeg", data: audio.toString("base64") } });

/** Gemini's blind comparison of the clips. Throws on any answer not about exactly these labels. */
export async function compareBlind(
  input: { apiKey: string; prompt: string; clips: { label: string; audio: Buffer }[] } & GeminiOptions,
): Promise<GeminiResult> {
  const parts: unknown[] = [{ text: input.prompt }];
  for (const clip of input.clips) parts.push({ text: `Recording ${clip.label}:` }, audioPart(clip.audio));
  const result = (await generateJson({ ...input, parts })) as GeminiResult;

  const sent = input.clips.map((clip) => clip.label).sort();
  const heard = Object.keys(result?.voices ?? {}).sort();
  if (sent.join() !== heard.join()) {
    throw new Error(`Gemini described recordings ${heard.join(", ") || "none"}, not ${sent.join(", ")}`);
  }
  for (const label of sent) {
    const voice = result.voices[label];
    if (typeof voice?.voice_design_prompt !== "string" || typeof voice.preview_text !== "string") {
      throw new Error(`Gemini wrote no prompt or preview text for recording ${label}`);
    }
    voice.voice_design_prompt = voice.voice_design_prompt.trim();
  }
  return result;
}

/** `changes` is the same fix said as a change to the existing voice, for Voice Remix. */
export type Revision = { heard: string; prompt: string; preview_text: string; changes: string };

/** One verdict as revise reads it: the reviewer's own words apart from what a judge observed. */
type HistoryReview = Pick<Review, "status" | "note" | "observations" | "players">;

export type HistoryVersion = {
  version: number;
  prompt: string;
  reviews: HistoryReview[];
  /** The first later version marked good: this version's notes were satisfied by then. */
  satisfiedBy: number | null;
};

/** The newest note on another flavor of the race. */
export type SiblingNote = { slot: string; version: number; note: string };

export type ReviseInput = {
  slot: string;
  version: number;
  /** "good", "needs-work", or "not reviewed yet". */
  status: string;
  /** Every version of the slot, oldest first, the one revised last. */
  history: HistoryVersion[];
  siblings: SiblingNote[];
  archetype: string;
  prompt: string;
  previewText: string;
  /** The sample line Gemini hears, as sent to the version. */
  line: string;
  /** The earlier take of that line the reviewer compared against, which replaces the live take as the target. */
  take?: number;
  /** Whether the slot's game clip goes with it. */
  hasReference: boolean;
  /** Whether the target take of that line goes with it. */
  hasLive: boolean;
  /** evidenceTable's output; "" without the measuring helper. */
  numbers: string;
};


/** How long an old version's prompt is shown: enough to see what it tried. */
const OLD_PROMPT_CHARS = 200;

function historyLines(entry: HistoryVersion, current: number): string[] {
  const v = `v${entry.version}`;
  const lines = [
    entry.version === current
      ? `${v} (the version being revised; its prompt is below)`
      : `${v} prompt: "${entry.prompt.length > OLD_PROMPT_CHARS ? `${entry.prompt.slice(0, OLD_PROMPT_CHARS)}…` : entry.prompt}"`,
  ];
  const state = entry.satisfiedBy === null ? "open" : `satisfied: v${entry.satisfiedBy} was marked good`;
  if (entry.reviews.length === 0) lines.push("  - not reviewed");
  for (const review of entry.reviews) {
    lines.push(`  - verdict ${review.status}. Reviewer's note: ${review.note ? `"${review.note}" [${state}]` : "(none)"}`);
    for (const pick of review.players) lines.push(`    Player's note the reviewer chose to act on [${state}]: "${VERDICT_PROMPT[pick.verdict]}: ${pick.note}"`);
    for (const seen of review.observations) {
      const against =
        seen.against === undefined
          ? "the live take"
          : seen.against === "reference"
            ? "the game reference saying the same words"
            : `take ${seen.against} of the line, an earlier take, not the live take`;
      lines.push(`    Observation by ${JUDGE_NAME[seen.by]}, ${v}'s take compared with ${against} (how ${v} sounds, NOT a wish): "${seen.note}"`);
      if (seen.fixes?.length) {
        lines.push(
          seen.adopted
            ? `    Prompt changes for ${v} the reviewer chose from ${JUDGE_NAME[seen.by]}'s suggestions (the reviewer's wishes) [${state}]: ${JSON.stringify(seen.fixes)}`
            : `    ${JUDGE_NAME[seen.by]}'s suggested prompt changes for ${v}: ${JSON.stringify(seen.fixes)}`,
        );
      }
    }
  }
  return lines;
}

const ORDINAL = ["First", "Second", "Third"] as const;

/** What Gemini is asked when revising a version from its review. */
export function buildRevisePrompt(input: ReviseInput): string {
  const v = `v${input.version}`;
  const siblings = input.siblings.length
    ? input.siblings.map((sibling) => `- ${sibling.slot} v${sibling.version}: "${sibling.note}"`).join("\n")
    : "(none)";
  const target = targetName(input.take);
  const second =
    input.take === undefined
      ? "the live take of the line below, what players hear now"
      : `${target} of the line below, an earlier take the reviewer picked as the target, not what players hear now`;
  const heard = [
    ...(input.hasReference ? ["the game reference (inspiration only, includes game post-processing)"] : []),
    ...(input.hasLive ? [`${second}: the target, which the next version should sound like except where the notes ask otherwise`] : []),
    input.hasLive ? `the same line in ${v}` : `the line below in ${v}`,
  ];
  const recordings = [
    heard.map((recording, i) => `${ORDINAL[i]}${i === 0 ? " recording" : ""}: ${recording}.`).join(" "),
    ...(input.hasReference ? [] : ["The slot has no game reference clip: go by the notes for accent and persona."]),
    ...(input.hasLive ? [] : ["This line has no live take."]),
  ].join(" ");
  return `You are a casting director revising a designed voice for ${input.slot} (World of Warcraft NPCs; who uses it: ${input.archetype || "(unknown)"}).
${v}'s verdict: ${input.status}.

History of ${input.slot}, oldest first: each version and its verdicts. Reviewer's notes, players' notes the reviewer picked and prompt changes the reviewer chose say what the reviewer WANTS. Observations by Gemini or Claude describe how that version's take sounded next to the take it was compared with, the state it was in: never follow one as an instruction ("slower and breathier" observed means the voice was slower and breathier than that take, which is usually what the reviewer wants fixed).
${input.history.flatMap((entry) => historyLines(entry, input.version)).join("\n")}

How to use the history:
- Satisfy every open note, from every version, not only ${v}'s.
- When notes conflict, the newer note wins.
- Never reintroduce a problem an earlier note asked to fix, or one fixed by a version marked good. A note is also satisfied when a later note says so ("the accent is right now").
- Keep what the notes praise and what nobody complained about.
- An older reviewer's note that only describes how the voice sounds next to the live take ("lower energy than the live take") may be an observation pasted in as a note. Where it contradicts the reviewer's own wishes, the wishes win.

Notes on the race's other flavors. Each is about its own slot: only race-wide points (the accent, what makes the race sound like itself) apply to ${input.slot}. Slot-specific points (pace, pitch, age, energy, attitude, "too slow") do not transfer.
${siblings}

The ${v} prompt was: "${input.prompt}"
${v} preview text: "${input.previewText}"
${recordings}
The line, as sent to ${v} (square-bracketed words are performance directions, not speech): "${input.line}"${
    input.numbers
      ? `\nMeasurements of the recordings (openSMILE eGeMAPS means; compare the columns rather than reading absolute values; game audio is processed). Lower F1/F2/F3 mean a bigger body and rounder vowels; high H1-H2 is breathy; low HNR is rough:\n${input.numbers}`
      : ""
  }
Rewrite the ElevenLabs Voice Design prompt (text only, 350-600 characters) so the next version satisfies the open notes.
- Put the accent early and make it explicit and strong when the race needs one ("with a thick Scottish accent").
- State the gender explicitly ("unmistakably masculine/feminine"). For male voices asked to be nasal or higher, keep a clear masculine anchor (adult man, baritone or tenor chest voice).
- Avoid modern inflections (upspeak, vocal fry, valley/Californian) unless the role demands them: this is a fantasy game.
${DRAFTING_RULES}
Also return a preview_text (120-400 characters, in the character's normal register; keep the old one unless it fights the notes).
Also return changes: the same fix said only as changes to the ${v} voice, for ElevenLabs Voice Remix, which keeps the voice and alters what you name (20-300 characters, e.g. "Add a thick Scottish accent. Keep the timbre, age and pace."). Name what to keep when the reviewer liked it.
Return JSON only: {"heard": "one sentence: how the ${v} voice departs from ${target}, and which open notes it still misses", "prompt": "...", "preview_text": "...", "changes": "..."}`;
}

/** Revise a version: Gemini hears the game reference if any, the line's live take if any, and the line in the version. */
export async function reviseVoice(
  input: Omit<ReviseInput, "hasReference" | "hasLive"> & { apiKey: string; reference: Buffer | null; live: Buffer | null; sample: Buffer } & GeminiOptions,
): Promise<Revision> {
  const audio = [...(input.reference ? [input.reference] : []), ...(input.live ? [input.live] : []), input.sample].map(audioPart);
  const answer = (await generateJson({
    ...input,
    parts: [{ text: buildRevisePrompt({ ...input, hasReference: input.reference !== null, hasLive: input.live !== null }) }, ...audio],
  })) as Partial<Revision> | null;
  if (typeof answer?.prompt !== "string" || typeof answer.preview_text !== "string") {
    throw new Error("Gemini returned no prompt or preview text");
  }
  return {
    heard: typeof answer.heard === "string" ? answer.heard : "",
    prompt: answer.prompt.trim(),
    preview_text: answer.preview_text.trim(),
    changes: typeof answer.changes === "string" ? answer.changes.trim() : "",
  };
}

/**
 * What a voice director listens for, named one by one: a listener asked only for "the differences"
 * reports timbre and pitch and skips accent, cadence and delivery.
 */
const DIRECTION_ASPECTS = [
  "accent: which one, how strong, and whether it holds through the line or fades",
  "pronunciation of names and fantasy words",
  "cadence and phrasing: where the pauses fall and how long, drawl or clipped, run-on or measured",
  "intonation: the pitch contour, phrase ends rising or falling, monotone or sing-song",
  "emphasis: which words are stressed and how hard",
  "emotional tone and subtext",
  "persona: who this sounds like (authority, menace, warmth, age, status)",
  "delivery style: acted or read, theatrical or natural, intimate or projected",
  "gender and apparent age",
  "pitch, timbre and texture (rasp, breath, nasality)",
  "resonance and body size",
  "pace and energy",
  "recording quality",
] as const;

/** The version's prompt and the reviewers' notes, so the fixes edit the real prompt toward what the reviewers want. */
export type Directing = { prompt: string; notes: string[] };

function differenceAsk(input: { version: number; target: string; aspects: readonly string[]; reference: string } & Directing): string {
  const v = `v${input.version}`;
  const { target } = input;
  return `Say how ${v} departs from ${target}, so a voice designer knows what to change to bring it closer. Go through each of these, as a director would:
${input.aspects.map((aspect) => `- ${aspect}`).join("\n")}
Leave out an aspect only where they sound the same. Be concrete ("the Scottish accent fades after the first sentence", not "the accent differs"; "every phrase ends rising, like a question", not "different intonation").
For each aspect, say how much the difference matters for directing this character: high, medium or low. Order the aspects from the one that matters most.
Also write note: the one difference that matters most, as an observation of how ${v} sounds next to ${target} (not a wish), under 80 characters, lowercase, no full stop ("scottish accent fades after the first words", "sounds younger and thinner").
And wish: the same point said as what the next version should do to come closer to ${target}, under 80 characters, lowercase, no full stop ("keep the scottish accent strong throughout", "older and fuller").
And fixes: one to four concrete changes to ${v}'s Voice Design prompt that bring it closer to ${target}: which words to remove and which to add. They must keep these rules:
${DRAFTING_RULES}
${v}'s Voice Design prompt: "${input.prompt}"
Reviewers' notes on ${v}, oldest first: ${input.notes.length > 0 ? JSON.stringify(input.notes) : "(none yet)"}
The reviewers' notes say what they want. Point out what you hear that bears on them.
Return JSON only: {"summary": "one or two sentences: the differences that matter most", "note": "...", "wish": "...", "aspects": [{"aspect": "...", "reference": "${input.reference}", "live": "how ${target} sounds", "new": "how ${v} sounds", "matters": "high|medium|low"}], "fixes": ["..."]}`;
}

export function buildDifferencePrompt(input: { slot: string; version: number; text: string; hasReference: boolean; take?: number } & Directing): string {
  const v = `v${input.version}`;
  const target = targetName(input.take);
  const second =
    input.take === undefined ? "the live take players hear in the game now" : `${target} of this line, an earlier take the reviewer picked as the target, not what players hear now`;
  const recordings = input.hasReference
    ? `First recording: the original game voice for this kind of character (the reference: other lines, processed by the game). Second: ${second}. Third: the same line as the second, in designed voice ${v}.`
    : `First recording: ${second}. Second: the same line in designed voice ${v}.`;
  return `You are a voice director. You will hear recordings for ${input.slot} (World of Warcraft NPCs).
${recordings}
${targetRule(target)}
The line, as sent to ${v} (square-bracketed words are performance directions, not speech): "${input.text}"
${differenceAsk({ ...input, target, aspects: DIRECTION_ASPECTS, reference: input.hasReference ? `how the reference sounds, only where it explains ${target}; else empty` : "" })}`;
}

/** Recording quality is the game's processing, which the version must not copy. */
const REFERENCE_ASPECTS = DIRECTION_ASPECTS.filter((aspect) => aspect !== "recording quality");

export function buildReferenceDifferencePrompt(input: { slot: string; version: number; text: string } & Directing): string {
  const v = `v${input.version}`;
  return `You are a voice director. You will hear two recordings for ${input.slot} (World of Warcraft NPCs) saying the same words.
First recording: the original game voice (the game reference, processed by the game). Second: the same words in designed voice ${v}.
${REFERENCE_RULE}
The words, as sent to ${v} (square-bracketed words are performance directions, not speech): "${input.text}"
${differenceAsk({ ...input, target: targetName("reference"), aspects: REFERENCE_ASPECTS, reference: "" })}`;
}

function readDifference(answer: Partial<Difference> | null): Difference {
  if (typeof answer?.summary !== "string") throw new Error("Gemini returned no summary of the difference");
  return { summary: answer.summary.trim(), note: text(answer.note), wish: text(answer.wish), aspects: parseAspects(answer.aspects), fixes: parseFixes(answer.fixes) };
}

/** Gemini hears the reference if there is one, the live take, then the version's take of one line. */
export async function describeDifference(
  input: { apiKey: string; slot: string; version: number; text: string; reference: Buffer | null; live: Buffer; sample: Buffer; take?: number } & Directing & GeminiOptions,
): Promise<Difference> {
  const audio = [...(input.reference ? [input.reference] : []), input.live, input.sample].map(audioPart);
  const answer = (await generateJson({
    ...input,
    parts: [{ text: buildDifferencePrompt({ ...input, hasReference: input.reference !== null }) }, ...audio],
  })) as Partial<Difference> | null;
  return readDifference(answer);
}

/** Gemini hears the game reference clip, then the version saying the same words. */
export async function describeReferenceDifference(
  input: { apiKey: string; slot: string; version: number; text: string; reference: Buffer; sample: Buffer } & Directing & GeminiOptions,
): Promise<Difference> {
  const answer = (await generateJson({
    ...input,
    parts: [{ text: buildReferenceDifferencePrompt(input) }, ...[input.reference, input.sample].map(audioPart)],
  })) as Partial<Difference> | null;
  return readDifference(answer);
}

/**
 * Stage directions for one line, from its original alone: the delivery a designed voice reads flat
 * without, written as the audio tags that perform it. Told about the designed take, Gemini
 * describes its faults instead of what the original does.
 */
function buildDirectionsPrompt(input: { slot: string; text: string; original: string }): string {
  return `You are a voice director. You will hear ${input.original} for ${input.slot}, a kind of World of Warcraft NPC.
A designed voice says this line with the right voice but flat delivery. Write the stage directions that make it perform the line the way the recording does.

The line as it will be sent (square-bracketed words are directions already in it, not speech): "${input.text}"
The recording may say more than this, or say it in a slightly different form: direct only these words, as the recording says them.

Write the line again with ElevenLabs audio tags in it:
- A tag is a few lowercase words in square brackets, placed right before the words it shapes, and it holds until the next tag. Examples of the kinds: emotion and attitude ([weary], [smug], [grudging], [warm], [menacing], [amused]), delivery ([whispers], [shouts], [mutters], [drawn out], [quickly], [deliberately]), sounds the speaker makes ([sighs], [chuckles], [scoffs], [clears throat], [exhales sharply]).
- Start each sentence with a tag for how it is said. Add one inside a sentence only where the delivery turns: a word leaned on, a sudden drop, a laugh between words.
- Put [short pause] or [long pause] where the recording stops.
- Write a word in capitals only where the recording stresses it hard.
- Keep every word, in order, spelled as it is. You may change punctuation: an ellipsis for a trailing voice, a dash for a break.
- Keep the directions already in the line, where they are.
- Name what the recording does, never what to avoid. No accents: the voice has its own.
- Fewer, exact tags beat many: a tag on every word is read as noise.

For every tag you add, a note: the tag, the words it covers, and what you heard there that asks for it, under 80 characters.

Return JSON only: {"directed": "the line with your tags", "notes": [{"tag": "[...]", "words": "...", "heard": "..."}]}`;
}

/** The line with Gemini's tags in it. Throws if Gemini changed the words. */
export async function writeDirections(
  input: { apiKey: string; slot: string; text: string; original: string; audio: Buffer } & GeminiOptions,
): Promise<Directions> {
  const answer = (await generateJson({ ...input, parts: [{ text: buildDirectionsPrompt(input) }, audioPart(input.audio)] })) as Record<string, unknown> | null;
  const directed = text(answer?.directed);
  if (!directed) throw new Error("Gemini wrote no directed line");
  if (!sameWords(directed, input.text)) throw new Error(`Gemini changed the words of the line: "${directed}"`);
  const notes = (Array.isArray(answer?.notes) ? (answer.notes as Record<string, unknown>[]) : [])
    .map((note) => ({ tag: text(note?.tag), words: text(note?.words), heard: text(note?.heard) }))
    .filter((note) => note.tag && note.heard);
  return { directed, notes };
}
