/**
 * What both judges of What's different share: the rules their prompts state the same way, and the
 * shape their answers are read into.
 */
import { EFFECT_WORDS, SIBILANT_WORDS } from "./limits";

/** Consonant wording makes every s harsh; effects come out badly. */
const quoted = (words: readonly string[]) => words.map((word) => `"${word}"`).join(", ");
export const DRAFTING_RULES = `- Never describe consonants or sibilants (no ${quoted(SIBILANT_WORDS)}): it makes every s harsh.
- Never describe post-processing (${EFFECT_WORDS.join(", ")}, filters). Describe a clean voice.`;

/** Without them the fixes edit a prompt the judge never saw, against no wishes. */
export type Directing = { prompt: string; notes: string[] };

export const directingText = (v: string, input: Directing) => `${v}'s Voice Design prompt: "${input.prompt}"
Reviewers' notes on ${v}, oldest first: ${input.notes.length > 0 ? JSON.stringify(input.notes) : "(none yet)"}`;

/** `indent` nests the rules under a bullet. */
export const fixesAsk = (indent = "") => `one to four concrete changes to the version's Voice Design prompt: which words to remove and which to add. They must keep these rules:
${DRAFTING_RULES.replace(/^/gm, indent)}`;

export const notesBear = (evidence: string) => `The reviewers' notes say what they want. Point out ${evidence} that bears on them.`;

/** How much an aspect's difference matters for directing the voice. */
export type Weight = "high" | "medium" | "low";

export const WEIGHTS: readonly Weight[] = ["high", "medium", "low"];

export type Aspect = { aspect: string; live: string; new: string; reference?: string; matters?: Weight };

export type Difference = {
  summary: string;
  /** The difference that matters most, as an observation of how the new voice sounds. */
  note: string;
  /** The same point as what the next version should do: the reviewer edits it into the note. */
  wish: string;
  aspects: Aspect[];
  /** Changes to the version's Voice Design prompt; the reviewer picks which to keep. */
  fixes: string[];
};

/**
 * Told only "compare", a judge treats the game reference as the ideal and finds the live take
 * lacking. The live take is what the team chose; the reference only says what kind of character it is.
 */
const LIVE_TARGET = "the live take";

export const targetRule = (target = LIVE_TARGET) =>
  `${target[0].toUpperCase()}${target.slice(1)} is the target: it is how this character should sound, and the designed version should sound like it. Judge the designed version against it. Never criticise ${target} or say it lacks anything. The game reference is the original actor, processed by the game: background only, for what kind of character this is. Where the reference and ${target} differ, ${target} wins: never ask the designed version for something ${target} does not have.`;

export const TARGET_RULE = targetRule();

/** What a designed take is compared with besides the live take: an earlier take by version, or the game reference clip. */
export type Against = number | "reference";

const REFERENCE_TARGET = "the game reference";

/**
 * Against the reference clip the version says the clip's own words, so the original actor is the target.
 * Told nothing of the game's processing, a judge asks the version to sound pitch-shifted and filtered.
 */
export const REFERENCE_RULE = `The game reference is the target: the original actor saying the same words, and how this character should sound. Judge the designed version against it. Never criticise the game reference or say it lacks anything. The game processed its audio (pitch-shifted, filtered, compressed): leave out differences that come from that processing, such as recording quality or a muffled or tinny sound, and never ask the designed version for them.`;

export const targetName = (take?: Against): string => (take === undefined ? LIVE_TARGET : take === "reference" ? REFERENCE_TARGET : `take ${take}`);

export const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Blank or non-string fixes are dropped. */
export const parseFixes = (value: unknown): string[] => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

/** A judge's aspects, checked: ones missing a side are dropped, an empty reference or unknown weight left out. */
export function parseAspects(value: unknown): Aspect[] {
  return (Array.isArray(value) ? (value as Record<string, unknown>[]) : [])
    .filter((a) => text(a?.aspect) && typeof a.live === "string" && typeof a.new === "string")
    .map((a) => ({
      aspect: text(a.aspect),
      live: text(a.live),
      new: text(a.new),
      ...(text(a.reference) ? { reference: text(a.reference) } : {}),
      ...(WEIGHTS.includes(a.matters as Weight) ? { matters: a.matters as Weight } : {}),
    }));
}

