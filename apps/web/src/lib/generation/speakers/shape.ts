/**
 * How each provider is sent a line, before the lexicon: the one function regenerate.ts and
 * the staleness check must agree on.
 *
 * A table keyed by layout (../layout.ts) rather than a Speaker method, because staleness judges
 * takes by whichever provider and model made them, with no Speaker -- and no key -- in hand. A
 * take is compared against its own layout's shaping, so it never reads as stale because another
 * provider or model would be sent the line differently.
 */
import type { Layout } from "../layout";
import { accentTagged, audioTags, mannerTags, SOUND, voiceAfter, type Shaping } from "../narration";

/**
 * Audio tags as brackets, then the directions. In that order, so a direction sits before the
 * words rather than before a `<hic>` not yet rewritten.
 */
function bracketed(text: string, raceTag: string | undefined, options: Shaping = {}): string {
  return accentTagged(audioTags(text), raceTag, options);
}

/**
 * How a paragraph break reaches fish-tts.ts, which speaks each paragraph on its own: every run
 * of whitespace holding a newline becomes exactly this, and every other run one space.
 */
export const PARAGRAPH_BREAK = "\n";

/**
 * fish.audio's S2 models fill a paragraph break with a sound nobody asked for -- a laugh, a
 * moan, a mumble -- in roughly a third of takes: tried on twelve esMX lines, three draws each,
 * 10 such sounds with the breaks sent and none with them flattened. So a break is never sent;
 * fish-tts.ts splits the line at PARAGRAPH_BREAK and joins the parts with a silence. The
 * break stays in the shaped text because that is where fish-tts.ts finds it, and because
 * moving one is then a text change the staleness check sees.
 *
 * Each paragraph is shaped on its own, so each opens with the race's accent direction: it
 * will be a request of its own, and a direction in an earlier one does not carry over. A voice
 * marker does carry over: it hands the rest of the line to its slot, paragraphs included, so
 * each paragraph is shaped knowing who is speaking when it starts.
 */
function paragraphed(text: string, raceTag: string | undefined, options: Shaping = {}): string {
  let voice: string | undefined;
  return text
    .split(/\s*\n\s*/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .map((paragraph) => {
      const shaped = bracketed(paragraph, raceTag, { ...options, voice });
      voice = voiceAfter(paragraph, voice);
      return shaped;
    })
    .join(PARAGRAPH_BREAK);
}

/**
 * fish.audio's S3 models take a line whole: a paragraph break is a pause there, not a place for
 * a sob, so the breaks are kept and fish-tts.ts cuts only where the voice changes. A blank line
 * stays a blank line and a single newline a single one, for the two lengths of pause. Four koKR
 * book pages, a list of ranks among them, read better sent whole than cut per line with
 * silences between.
 *
 * The directions go once, before each speaker's stretch. `[whispering]` once ahead of a
 * four-paragraph line held to its last sentence (6 dB under the undirected take there), and
 * repeating it per paragraph or per sentence made it no quieter. A manner clause the NPC acts
 * out (`<중얼거리며>`) becomes a cue too, as a sound does: read by the narrator it cut the
 * NPC's sentence in two, and as a cue the NPC muttered it.
 */
function fishS3(text: string, raceTag: string | undefined, options: Shaping = {}): string {
  const laidOut = text
    .trim()
    .replace(/\s+/g, (run) => {
      const newlines = run.split("\n").length - 1;
      return newlines >= 2 ? "\n\n" : newlines === 1 ? "\n" : " ";
    });
  return accentTagged(audioTags(mannerTags(laidOut)), raceTag, { ...options, repeat: false });
}

/**
 * VoiceStudio is sent its directions in a request field, so the text carries none. It has no
 * syntax for the NPC's sounds either and would say their names, so they are dropped.
 */
function voiceStudio(text: string): string {
  return text
    .replace(SOUND, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/[ \t]+/g, " ")
    .trim();
}

// fish.audio's S2 models read [bracketed] cues as directions too, so it is shaped the same
// way until listening shows which of them it performs.
//
// `raceTag` is the line's own slot's direction (directionFor).
export const SHAPE: Record<
  Layout,
  (text: string, raceTag: string | undefined, options?: Omit<Shaping, "voice">) => string
> = {
  elevenlabs: bracketed,
  fish: paragraphed,
  "fish-s3": fishS3,
  voicestudio: voiceStudio,
};
