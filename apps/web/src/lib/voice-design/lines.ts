/**
 * Which corpus lines a designed voice is judged on, and who it has to suit.
 *
 * A voice must suit the NPCs who use the slot, not the flavor's name, and is judged best on varied
 * lines: a quest line, a bark, a plain gossip line. Only a stretch of a line is voiced, since more
 * costs credits and makes a voice no easier to judge by ear.
 */
import type { CorpusLine } from "@/lib/corpus";
import { segments, sentences } from "@/lib/generation/narration";
import { shuffle } from "@/lib/shuffle";

/** Longer sentences cost credits and tell a listener nothing a 400-character one does not. */
export const MAX_SAMPLE_CHARS = 400;

/** A word or two tells a listener little about a voice; a long sentence costs credits for nothing more. */
const SAMPLE_WORDS = { min: 10, max: 15 };

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * What a sample voices of a line: the whole sentences, run together, nearest to SAMPLE_WORDS. Of
 * equals, the fewest sentences, then the earliest. A sentence is never cut, so one longer than
 * SAMPLE_WORDS.max is voiced whole.
 */
export function sampleText(text: string): string {
  const all = sentences(text);
  const words = all.map(wordCount);
  let best = { text: "", miss: Infinity, joined: Infinity };
  for (let start = 0; start < all.length; start++) {
    let count = 0;
    let end = start;
    while (end < all.length && count < SAMPLE_WORDS.min) count += words[end++];
    const miss = Math.max(SAMPLE_WORDS.min - count, count - SAMPLE_WORDS.max, 0);
    const joined = end - start;
    if (miss < best.miss || (miss === best.miss && joined < best.joined)) best = { text: all.slice(start, end).join(" "), miss, joined };
  }
  return best.text;
}
export const MIN_BARK_CHARS = 20;

/** A line spoken by the slot alone: narration or a marker would hand part of it to another voice. */
export function soloLine(line: CorpusLine, slot: string): boolean {
  if (line.voice !== slot || !line.generatable) return false;
  return segments(line.text).every((segment) => segment.speaker === "npc" && !segment.voice);
}

export function slotNpcs(lines: readonly CorpusLine[], slot: string, limit = 12): string[] {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.voice !== slot || !line.generatable) continue;
    counts.set(line.npcName, (counts.get(line.npcName) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([name]) => name);
}

/** slotNpcs for many slots at once: one pass over the corpus rather than one per slot. */
export function slotExamples(lines: readonly CorpusLine[], slots: readonly string[], limit = 3): Map<string, string[]> {
  const wanted = new Set(slots);
  const bySlot = new Map<string, CorpusLine[]>();
  for (const line of lines) {
    if (!wanted.has(line.voice)) continue;
    const own = bySlot.get(line.voice);
    if (own) own.push(line);
    else bySlot.set(line.voice, [line]);
  }
  return new Map(slots.map((slot) => [slot, slotNpcs(bySlot.get(slot) ?? [], slot, limit)]));
}

const kind = (line: CorpusLine) => line.lineId.slice(0, 2);
/** Lines are sorted by their sample, and finding one scans every sentence of the line. */
const sampleLengths = new WeakMap<CorpusLine, number>();
function sampleLength(line: CorpusLine): number {
  let length = sampleLengths.get(line);
  if (length === undefined) sampleLengths.set(line, (length = sampleText(line.text).length));
  return length;
}
const byLength = (a: CorpusLine, b: CorpusLine) => sampleLength(a) - sampleLength(b) || a.lineId.localeCompare(b.lineId);

/** A slot's lines worth sampling, shortest sample first. */
function usableLines(lines: readonly CorpusLine[], slot: string): CorpusLine[] {
  const seen = new Set<string>();
  return lines
    .filter((line) => soloLine(line, slot) && sampleLength(line) <= MAX_SAMPLE_CHARS)
    .filter((line) => !seen.has(line.lineId) && seen.add(line.lineId))
    .sort(byLength);
}

const isBark = (line: CorpusLine) => kind(line) === "f:" && sampleLength(line) >= MIN_BARK_CHARS;
/** A quest line, a bark or a gossip line, as `prefix` names it: "q:", "f:" or "g:". */
const ofKind = (prefix: string) => (prefix === "f:" ? isBark : (line: CorpusLine) => kind(line) === prefix);

/** Tops `picked` up to three from `rest`, in the order given. */
function topUp(picked: (CorpusLine | undefined)[], rest: readonly CorpusLine[]): CorpusLine[] {
  const chosen = picked.filter((line): line is CorpusLine => line !== undefined);
  for (const line of rest) {
    if (chosen.length >= 3) break;
    if (!chosen.includes(line)) chosen.push(line);
  }
  return chosen;
}

const pickDefaults = (usable: readonly CorpusLine[]): CorpusLine[] => {
  const gossip = usable.filter(ofKind("g:"));
  return topUp([usable.filter(ofKind("q:")).at(-1), usable.find(isBark), gossip[Math.floor(gossip.length / 2)]], [...usable].reverse());
};

/**
 * Up to three lines, by their sample text: the longest quest line, the shortest bark, a middling
 * gossip line. A slot without one of the kinds gets the next-longest of what it has instead.
 */
export function defaultSampleLines(lines: readonly CorpusLine[], slot: string): CorpusLine[] {
  return pickDefaults(usableLines(lines, slot));
}

/** Topped up from the default lines where the corpus lost one, so a new take is judged on the same lines. */
export function sameSampleLines(lines: readonly CorpusLine[], slot: string, heard: readonly string[]): CorpusLine[] {
  const own = usableLines(lines, slot);
  const byId = new Map(own.map((line) => [line.lineId, line]));
  return topUp(
    heard.map((id) => byId.get(id)),
    pickDefaults(own),
  );
}

/**
 * Three other lines of the same kinds, picked at random, for when the usual ones say little about
 * the voice. A slot with too few lines to avoid every one already heard repeats some.
 */
export function otherSampleLines(lines: readonly CorpusLine[], slot: string, heard: readonly string[], random = Math.random): CorpusLine[] {
  const usable = usableLines(lines, slot);
  const old = new Set(heard);
  const fresh = usable.filter((line) => !old.has(line.lineId));
  const pick = (list: readonly CorpusLine[]) => list[Math.floor(random() * list.length)];
  return topUp(
    [pick(fresh.filter(ofKind("q:"))), pick(fresh.filter(isBark)), pick(fresh.filter(ofKind("g:")))],
    [...shuffle(fresh, random), ...shuffle(usable.filter((line) => old.has(line.lineId)), random)],
  );
}

/** The slot's line `lineId` as it reads now, for one line voiced again; null once the corpus lost it. */
export function sameSampleLine(lines: readonly CorpusLine[], slot: string, lineId: string): CorpusLine | null {
  return usableLines(lines, slot).find((line) => line.lineId === lineId) ?? null;
}

/**
 * A line in place of `replaced`, picked at random: of its kind if the slot has one not heard yet,
 * else of any kind. Null when every usable line is already heard.
 */
export function otherSampleLine(lines: readonly CorpusLine[], slot: string, replaced: string, heard: readonly string[], random = Math.random): CorpusLine | null {
  const old = new Set([...heard, replaced]);
  const fresh = usableLines(lines, slot).filter((line) => !old.has(line.lineId));
  const sameKind = fresh.filter(ofKind(replaced.slice(0, 2)));
  const pool = [sameKind, fresh].find((list) => list.length > 0) ?? [];
  return pool[Math.floor(random() * pool.length)] ?? null;
}

/** Lines long enough to be Voice Design's preview text, in the character's own register. */
export function previewTextCandidates(lines: readonly CorpusLine[], slot: string, limit = 8): string[] {
  const texts = new Set<string>();
  for (const line of lines) {
    if (soloLine(line, slot) && line.text.length >= 100 && line.text.length <= 300) texts.add(line.text.trim());
  }
  return [...texts].sort((a, b) => a.length - b.length).slice(0, limit);
}
