/**
 * Which voices this project needs, and what a valid voice name is.
 *
 * The set is the roster (roster-store.ts), so a voice exists here -- and can be given clips and
 * cloned -- before the first line for it is accepted. The corpus only counts what each one
 * carries. The names are the ones tts_cli/voices.py matches on: `race-gender-flavor`, and
 * nothing else is usable, because a stock library voice's name cannot express that mapping.
 *
 * Being a closed set also makes it a whitelist, which is what keeps a slot name safe to use as
 * a path segment. Same reasoning as isSafeAudioPath in range.ts.
 */
import type { CorpusLine } from "@/lib/corpus";
import type { Lang } from "@/lib/lang";
import { memoOn } from "@/lib/memo";
import { corpus } from "@/lib/quests/catalogue";
import { hasNarration, NARRATOR_VOICE } from "@/lib/generation/narration";

import { parseCloneName } from "./clone-name";
import type { Roster } from "./roster";
import { loadRoster } from "./roster-store";

export type VoiceSlot = {
  /** e.g. "orc-male-shady" — the ElevenLabs voice name this project resolves by. */
  name: string;
  /** The roster's, not the name's: `elemental-earth` is a flavor of a type with no gender. */
  race: string;
  gender: string | null;
  /** Corpus lines this voice would speak. */
  lineCount: number;
  /** Distinct NPCs using it, which is the better measure of how much it carries. */
  npcCount: number;
};

/**
 * Every voice on the roster something is read by, with what it carries.
 *
 * Alphabetical rather than busiest-first: at fifty-odd voices the list is something you
 * navigate to find one row, and the flavors of a race-gender then sit together.
 *
 * Only generatable lines count: lines with unresolved template tokens are never voiced. The
 * narrator also reads the stage directions inside other NPCs' lines (generation/narration.ts),
 * so those count towards it as well as the lines it speaks itself.
 */
function voiceSlots(corpusLines: readonly CorpusLine[], roster: Roster): VoiceSlot[] {
  const lines = new Map<string, number>();
  const npcs = new Map<string, Set<number>>();
  const count = (voice: string, npcId: number) => {
    lines.set(voice, (lines.get(voice) ?? 0) + 1);
    if (!npcs.has(voice)) npcs.set(voice, new Set());
    npcs.get(voice)!.add(npcId);
  };

  for (const line of corpusLines) {
    if (hasNarration(line.text) && line.voice !== NARRATOR_VOICE) count(NARRATOR_VOICE, line.npcId);
    if (line.generatable || awaitsTranslation(line)) count(line.voice, line.npcId);
  }

  return roster.voiceNames.filter((name) => isUsed(roster, name)).map((name) => {
    const { race, gender } = roster.familyOf(name)!;
    return { name, race, gender: gender || null, lineCount: lines.get(name) ?? 0, npcCount: npcs.get(name)?.size ?? 0 };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** The narrator reads every line's stage directions, whatever type it is assigned to. */
function isUsed(roster: Roster, name: string): boolean {
  return roster.isRead(name) || name === NARRATOR_VOICE;
}

/** The roster's voices that are slots, for checking many names against one roster. */
export function usedVoices(roster: Roster): Set<string> {
  return new Set(roster.voiceNames.filter((name) => isUsed(roster, name)));
}

/**
 * A line this language has yet to translate is not generatable, yet its voice will speak it once
 * it is. One whose NPC has no type has no voice to speak it.
 */
function awaitsTranslation(line: CorpusLine): boolean {
  return line.skipReason === "untranslated" && line.race !== "";
}

const slotsKey = Symbol.for("spoken.voice-slots");

/**
 * The language's own corpus, not English's: it voices every line with this language's roster,
 * splits a moment the way this language's text does, and lists a line once however many
 * content patches English keeps it for.
 *
 * Tied to the catalogue's own array rather than memoised forever: the counts come from the
 * lines, and the lines are a table now -- an edit that moves a line to another voice moves
 * the counts with it. Per roster too, as each team's is its own instance.
 */
export async function slots(lang: Lang): Promise<VoiceSlot[]> {
  // A voice an admin just added is a slot before any line speaks in it.
  const [{ lines }, roster] = await Promise.all([corpus(lang), loadRoster(lang)]);
  const perRoster = memoOn(slotsKey, lines, () => new WeakMap<Roster, VoiceSlot[]>());
  let value = perRoster.get(roster);
  if (!value) perRoster.set(roster, (value = voiceSlots(lines, roster)));
  return value;
}

/**
 * Whether a string names a voice this project uses.
 *
 * Every route that takes a voice name from the URL goes through this before touching the
 * filesystem or ElevenLabs. Membership of a fixed set, not pattern matching: `../` and an
 * absolute path fail for the same reason `orc-mail` does.
 *
 * Asked of the roster directly rather than of slots(): the names are the same, and slots()
 * costs a corpus stamp query per call, which /voices paid once per slot and once per voice
 * in the ElevenLabs account, in series.
 */
export async function isVoiceSlot(name: string, lang: Lang): Promise<boolean> {
  // The roster alone, not isVoice: a model slot (voices.ts isModelVoice) names the voice some
  // lines are in, but nothing may be cloned, cut or uploaded for one until which voice each
  // model gets has been decided.
  const roster = await loadRoster(lang);
  return roster.voiceNames.includes(name) && isUsed(roster, name);
}

/**
 * Which of these clone names (clone-name.ts) name a slot of their language: isVoiceSlot for a
 * whole ElevenLabs account at once, each language's roster loaded once rather than per voice.
 */
export async function slotClones(names: readonly string[]): Promise<Set<string>> {
  const clones = names.flatMap((name) => {
    const clone = parseCloneName(name);
    return clone ? [{ name, ...clone }] : [];
  });
  const langs = [...new Set(clones.map((clone) => clone.lang))];
  const rosters = new Map(
    await Promise.all(langs.map(async (lang) => [lang, usedVoices(await loadRoster(lang))] as const)),
  );
  return new Set(clones.filter((clone) => rosters.get(clone.lang)?.has(clone.voice)).map((clone) => clone.name));
}
