/**
 * Telling an NPC's words apart from the game's stage directions.
 *
 * Blizzard writes directions inside angle brackets, inside the NPC's own quest text:
 * "<Advisor Belgrum opens the note and begins to read.>" is not the dwarf speaking, and having
 * him read it aloud in character is worse than saying nothing.
 *
 * Free of node imports on purpose: the search filter and the result row both need this and run
 * in the browser. Same reasoning as the note atop lib/line-fields.ts.
 */

import { npcKey, type CorpusLine } from "@/lib/corpus";
import { VOICE_NAME_PATTERN } from "@/lib/voices/voices";

/**
 * The one narrator, for now.
 *
 * Not in the corpus and not a `race-gender-flavor` slot, so it is resolved by name against the
 * account's voices at generation time. Choosing a narrator per line or per race is a later
 * setting; hardcoding it keeps this change to the mechanism.
 */
export const NARRATOR_VOICE = "narrator-male";

/**
 * `voice` is set on an npc segment spoken by a slot other than the line's own: see VOICE_MARKER.
 * Absent, the line's own voice speaks it, which is every line without a marker.
 */
export type Segment = { speaker: "npc" | "narrator"; voice?: string; text: string };

/**
 * A sound's text, inside its brackets: a lowercase first letter, or a short word in a script
 * with no letter case at all - `<嗝>`, `<咳嗽>`, `<콜록>`, `<猪哼声>`.
 *
 * Four characters is where the corpus draws the line: every caseless sound in it is three or
 * fewer, and its shortest caseless direction is six.
 */
const SOUND_INNER = String.raw`\p{Ll}[^<>]*|\p{Lo}[^<>]{0,3}`;

/**
 * A bracketed span that is not a sound: the game narrating, whoever wrote it.
 *
 * Blizzard writes both stage directions and NPC sounds in angle brackets. A direction names
 * someone - "Eva weeps.", "Motega shrugs his shoulder" - and a sound is a bare lowercase word:
 * <hic>, <cough>, <sigh>, <mutters>. SOUND_INNER decides which, in any script's letters, and
 * whatever it declines to call a sound is the narrator's to read.
 *
 * Capitalisation alone, note. Also requiring a closing full stop is tempting and wrong -
 * "Motega shrugs his shoulder" has none.
 *
 * Never empty: `<>` is nobody's line, so it is left where it is rather than handed over.
 */
const DIRECTION = new RegExp(String.raw`(<(?!(?:${SOUND_INNER})>)[^<>]+>)`, "u");

// Underscores leave angle brackets available for stage directions and sounds.
const marker = (slot: string) => String.raw`(?<!\w)_${slot}_(?!\w)`;
export const VOICE_MARKER = new RegExp(marker(`(${VOICE_NAME_PATTERN})`));

/** A direction or a marker, whichever comes first: what a line is cut at. */
const CUT = new RegExp(
  String.raw`(<(?!(?:${SOUND_INNER})>)[^<>]+>|${marker(VOICE_NAME_PATTERN)})`,
  "u",
);

/** The slot a piece names, when the piece is nothing but a marker. */
function markedVoice(piece: string): string | undefined {
  const match = piece.trim().match(VOICE_MARKER);
  return match && match[0] === piece.trim() ? match[1] : undefined;
}

/** Every marker that hands the line over, and where it stands. One inside a stage direction does not. */
export function voiceMarkers(text: string): { start: number; end: number; voice: string }[] {
  let end = 0;
  return text.split(CUT).flatMap((piece) => {
    const start = end;
    end += piece.length;
    const voice = markedVoice(piece);
    return voice === undefined ? [] : [{ start, end, voice }];
  });
}

export function markerText(voice: string): string {
  return `_${voice}_`;
}

/** Whether a marker put at `start`, with a space after it, would hand the line over. */
export function markerCanStartAt(text: string, start: number): boolean {
  const sample = `${text.slice(0, start)}${markerText("a")} ${text.slice(start)}`;
  return voiceMarkers(sample).some((found) => found.start === start);
}

// Takes marked with these names already switch voices, so their hashes must not move.
const HYPHENATED_SLOT = /^[a-z].*-/;

export function hasPreviouslyLiteralMarker(text: string): boolean {
  return text.includes("_") && voiceMarkers(text).some(({ voice }) => !HYPHENATED_SLOT.test(voice));
}

/** The race a slot is cast from, which is what an accent direction is keyed by. */
function raceOf(voice: string): string {
  return voice.split("-")[0];
}

/**
 * The direction a slot is spoken with: its race's, then its own.
 *
 * The map is keyed by race (`gnome`) or by slot (`gnome-male-young`). A race's direction is
 * the accent every voice of it shares; a slot's is what one voice needs on top - the young
 * gnome whose neutral clips eleven_v3 reads as a woman. Both rather than the slot's alone, so
 * giving one dwarf flavor a direction does not quietly drop its brogue.
 */
export function directionFor(voice: string, tags: Record<string, string>): string | undefined {
  const race = raceOf(voice);
  const own = [tags[race], voice === race ? undefined : tags[voice]].filter(Boolean);
  return own.length > 0 ? own.join(" ") : undefined;
}

/** `tags` without the entries directionFor reads for `voice`, so another voice in its line keeps its own. */
export function withoutDirectionFor(voice: string, tags: Record<string, string>): Record<string, string> {
  const rest = { ...tags };
  delete rest[raceOf(voice)];
  delete rest[voice];
  return rest;
}

/**
 * The NPC direction for a file, only when every NPC speaking it has the same one: a gossip file
 * is shared by every NPC of a voice saying the same words, and one pirate must not make it a
 * pirate's line for all of them. `directions` is keyed by npcKey.
 */
export function npcDirection(
  lines: Pick<CorpusLine, "npcType" | "npcId">[],
  directions: Map<string, string>,
): string | undefined {
  const found = new Set(lines.map((line) => directions.get(npcKey(line))));
  const [only] = found;
  return found.size === 1 ? only : undefined;
}

/**
 * A stored direction as it is typed: its words, without the square brackets around them.
 *
 * Stored bracketed, because that is the form eleven_v3 performs and the form every take so far
 * was hashed with - settings.ts adds them on save. Leaves a value that is not one bracketed
 * span as it is, so it round-trips through the form unchanged.
 */
export function bareDirection(tag: string): string {
  const match = tag.trim().match(/^\[([^[\]]*)\]$/);
  return match ? match[1].trim() : tag.trim();
}

/** A sound the NPC makes, not the game narrating: what SOUND_INNER claims. */
export const SOUND = new RegExp(String.raw`<(${SOUND_INNER})>`, "gu");

/** Every direction in a string: SOUND_INNER's leftovers, for the one caller that strips them all. */
const DIRECTIONS = new RegExp(String.raw`<(?!(?:${SOUND_INNER})>)[^<>]+>`, "gu");

/**
 * The NPC's own sounds, rewritten into ElevenLabs' audio-tag syntax.
 *
 * Blizzard writes them in angle brackets - `<hic>`, `<cough>`, `<sigh>`, `<mutters>` - and
 * ElevenLabs writes them in square ones. eleven_v3, the default everywhere, performs a tag
 * rather than reading it; the angle-bracket form is not syntax to any model and would be
 * spoken aloud or refused by the gate.
 *
 * Applied to the whole line before segments(), so it reaches the single-voice path too: a line
 * whose only bracket is a sound never goes near the dialogue endpoint. What is not a sound is
 * left bracketed for segments() to hand to the narrator, and an unbalanced bracket is left as
 * damage for the gate to refuse.
 */
export function audioTags(text: string): string {
  return text.replace(SOUND, "[$1]");
}

/**
 * How the speaker says the line, written as a Korean adverbial clause: `<중얼거리며>`,
 * `<씩 웃으며>`, `<물약을 건네 받아 마시며>`. Longer than a sound, so DIRECTION hands it to the
 * narrator, who then reads "muttering" aloud between two halves of the NPC's sentence. A
 * description of the scene ends in a noun or a full verb instead (`<흐느끼는 에바>`,
 * `<여군주 프레스톨이 노려봅니다.>`) and stays the narrator's.
 */
export const MANNER = /<([^<>]*\p{Script=Hangul}[^<>]*며)>/gu;

export function mannerTags(text: string): string {
  return text.replace(MANNER, "[$1]");
}

/**
 * Where a sentence ends: `.`, `!` or `?`, any closing quotes or brackets, then whitespace. Not
 * inside an ellipsis, spaced or not, and not after a title ("Mr. Flint"), the corpus's two
 * mid-sentence full stops.
 */
const SENTENCE_END = /((?<!\b(?:Mr|Mrs|Ms|Dr|Lt|Sgt|Capt|Prof)|\.\s?)[.!?]["'\u201d\u2019)\]]*)(\s+)(?=[^\s.])/g;

/** `text` cut at the same sentence ends the NPC's direction is repeated at. */
export function sentences(text: string): string[] {
  const trimmed = text.trim();
  const found: string[] = [];
  let start = 0;
  for (const end of trimmed.matchAll(SENTENCE_END)) {
    const stop = end.index + end[1].length;
    found.push(trimmed.slice(start, stop));
    start = stop + end[2].length;
  }
  found.push(trimmed.slice(start));
  return found;
}

/**
 * `raceTags` is the whole map, for a stretch a voice marker hands to another slot; `voice` is
 * the slot already speaking where the text starts; `npc` is the NPC's own direction.
 */
export type Shaping = {
  raceTags?: Record<string, string>;
  voice?: string;
  npc?: string;
  /** Put the NPC's direction before every sentence too, for a model that drifts off it. */
  repeat?: boolean;
};

/**
 * The direction for a slot (see directionFor), prefixed to the words the NPC says, then the
 * NPC's own direction after it and again in front of every later sentence.
 *
 * Dwarves are the reason this exists: they are meant to have a strong Scottish brogue, and
 * an instant clone read by eleven_v3 returns something closer to RP. The model has no other
 * channel for direction - a text-to-speech request carries text, settings and a seed,
 * nothing else - so the direction has to travel inside the text.
 *
 * The NPC's direction is repeated because eleven_v4 performs it for a few words and then
 * drifts back to the voice's own delivery. The slot's is not, so its takes stay current and
 * its characters are paid once.
 *
 * Applied per stretch of speech rather than once at the front, because a line can be
 * interrupted by a stage direction that `narrator-male` reads. Tagging the whole string would
 * tell the narrator to sound like a dwarf too, and would leave the second half of the NPC's
 * own speech untagged.
 *
 * Runs after audioTags, so the sounds it rewrote are square-bracketed by now and stay with
 * the speech that makes them. Angle brackets are still what separates a direction from
 * speech here, and an unbalanced one is left as damage for the gate to refuse.
 */
export function accentTagged(text: string, tag: string | undefined, options: Shaping = {}): string {
  const { raceTags = {}, voice, npc, repeat = true } = options;
  let current = voice;
  return text
    .split(CUT)
    .map((piece) => {
      const marked = markedVoice(piece);
      if (marked) {
        current = marked;
        return piece;
      }
      // A marked stretch takes its own slot's direction, not the line's or the NPC's: Wizbang
      // is a goblin whoever gave the quest.
      const own = current ? directionFor(current, raceTags) : [tag, npc].filter(Boolean).join(" ");
      if (DIRECTION.test(piece) || !piece.trim() || !own) return piece;
      // Sentences first, so a full stop inside the direction just prefixed is not one.
      const repeated = !current && npc && repeat ? piece.replace(SENTENCE_END, `$1$2${npc} `) : piece;
      return repeated.replace(/^(\s*)/, `$1${own} `);
    })
    .join("");
}

/**
 * The slot speaking at the end of `text`, starting from `voice`: how a marker carries across
 * the paragraphs fish.audio is shaped one at a time.
 */
export function voiceAfter(text: string, voice?: string): string | undefined {
  let current = voice;
  for (const piece of text.split(CUT)) current = markedVoice(piece) ?? current;
  return current;
}

export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let voice: string | undefined;
  for (const piece of text.split(CUT)) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const marked = markedVoice(trimmed);
    if (marked) {
      voice = marked;
      continue;
    }
    const direction = DIRECTION.test(trimmed) && trimmed.startsWith("<") && trimmed.endsWith(">");
    out.push(
      direction
        ? { speaker: "narrator", text: trimmed.slice(1, -1).trim() }
        : { speaker: "npc", ...(voice ? { voice } : {}), text: trimmed },
    );
  }
  return out;
}

export function hasNarration(text: string): boolean {
  return segments(text).some((segment) => segment.speaker === "narrator");
}

/**
 * Whether the narrator reads every word of a line spoken in `voice`. A marker handing a stretch
 * to an NPC's slot makes it an NPC's line too, so re-voicing the NPCs must not skip it; an NPC's
 * line that is nothing but a stage direction is the narrator's, whatever its voice.
 */
export function narratorOnly(voice: string, text: string): boolean {
  return segments(text).every((segment) => slotOf(segment, voice) === NARRATOR_VOICE);
}

/**
 * The slot that reads a segment of a line spoken in `voice`. By name, because narrator-male is
 * not a race-gender-flavor slot and a marked slot has no corpus line to read it off.
 */
export function slotOf(segment: Segment, voice: string): string {
  return segment.speaker === "narrator" ? NARRATOR_VOICE : (segment.voice ?? voice);
}

/**
 * Every slot that reads part of a line spoken in `voice`, in order of first use. `voice` itself
 * is absent when the narrator or a marked slot reads every word.
 */
export function slotsOf(text: string, voice: string): string[] {
  return [...new Set(segments(text).map((segment) => slotOf(segment, voice)))];
}

/**
 * The direction a segment is spoken with, for a provider that takes it beside the text. It must
 * match what the text carries for the others: a marked stretch takes only its own slot's, and
 * the line's own voice takes its slot's and then the NPC's.
 */
export function segmentDirection(
  segment: Segment,
  voice: string,
  raceTags: Record<string, string>,
  npc: string | undefined,
): string | undefined {
  if (segment.speaker === "narrator") return undefined;
  const own = directionFor(slotOf(segment, voice), raceTags);
  if (segment.voice) return own;
  return [own, npc].filter(Boolean).join(" ") || undefined;
}

/**
 * Whether an override only puts stage directions back, changing no words.
 *
 * The pipeline stripped 314 directions before synthesis and they were restored as overrides,
 * which made every one of those lines look hand-rewritten. They are not: the text is
 * Blizzard's own, with a sentence the pipeline had deleted put back. Someone reviewing
 * rewrites wants the lines a human made a judgement about - "adventurerama", the war-effort
 * tallies, the line that is the single letter "x" - not these.
 *
 * Derived rather than recorded, so it needs no column and cannot drift: edit the words of a
 * restored line and it becomes a rewrite, and starts saying so.
 */
export function restoresOnlyNarration(overrideText: string, corpusText: string): boolean {
  return overrideText.replace(DIRECTIONS, "").replace(/\s+/g, " ").trim() ===
    corpusText.replace(/\s+/g, " ").trim();
}
