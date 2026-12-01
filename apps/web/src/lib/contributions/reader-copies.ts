/**
 * Whether a class or race word in a contribution is the player's or the line's own, read off
 * other players' copies of the same line.
 *
 * Intake swaps every reader word for its token, so "the tauren of Mulgore" sent by a
 * tauren arrives as "the $R of Mulgore". An orc's copy of the same line settles it: "orc" in that
 * place means the word is the player's, "tauren" means it is the line's. Copies that read the same
 * once swapped are one row, so the copies that can settle a word are the other rows of the key and
 * language. A gossip key holds a whole NPC, so another row may be another line: a copy counts only
 * where its text matches this one with the reader words as gaps.
 *
 * Node-free, but it reads `raw`, which never leaves the server.
 */
import { normaliseText } from "@readables-tools/lib/text.mjs";

import { PARTICLE_PAIRS } from "@/lib/player-words";

import type { Finding } from "./checks";
import { parseEnvelope, type Envelope } from "./envelope";
import { detemplated, detemplatedKeeping, raceWordsOf, readerWords, type ReaderWord } from "./reader";

/** Another row of the same key and language, as its client sent it. */
export type Copy = { id: number; raw: string };

export type ReaderJudgement = {
  /** The text with every word the copies show to be the line's own put back as written. */
  text: string;
  findings: Finding[];
  /** The first word put back, for the review page to mark. */
  change?: { removed: string; added: string };
};

/** More gaps than this and a copy could match by accident, and the pattern costs too much to try. */
const MOST_WORDS = 6;

/** Longer than any class or race the game has. */
const LONGEST_WORD = 64;

const PARTICLE_PAIR = new Map(PARTICLE_PAIRS.flatMap((pair) => pair.map((form) => [form, pair] as const)));
const PARTICLE_FORMS = [...PARTICLE_PAIR.keys()].sort((a, b) => b.length - a.length);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The text that follows a reader word, as a pattern. A Korean particle glued to the word takes the
 * form the word's last letter calls for, so another player's copy may carry the pair's other form.
 */
function followingPattern(literal: string): string {
  const form = PARTICLE_FORMS.find((candidate) => literal.startsWith(candidate) && !/^\p{sc=Hangul}/u.test(literal.slice(candidate.length)));
  if (!form) return escaped(literal);
  return `(?:${PARTICLE_PAIR.get(form)!.map(escaped).join("|")})${escaped(literal.slice(form.length))}`;
}

/** The text with each reader word as a gap, so a copy of the same line from any reader matches it. */
function patternOf(text: string, words: readonly ReaderWord[]): RegExp | null {
  if (words.length === 0 || words.length > MOST_WORDS) return null;
  let source = `^${escaped(text.slice(0, words[0].start))}`;
  words.forEach((word, index) => {
    source += `(.{1,${LONGEST_WORD}}?)`;
    source += followingPattern(text.slice(word.end, words[index + 1]?.start ?? text.length));
  });
  return new RegExp(`${source}$`, "su");
}

type Reader = { race: string[]; class: string[]; label: Record<ReaderWord["kind"], string> };

/**
 * The class and race words a reader's client shows, in lower case. A race includes the short word
 * its lines use, so the two zhCN branches that both say 天裔 count as one race and not as each
 * other's witness.
 */
function readerOf(fields: Record<string, string>): Reader {
  const words = (...keys: string[]) => keys.flatMap((key) => (fields[key] ? [fields[key].toLowerCase()] : []));
  return {
    race: words("readerRace").flatMap((race) => raceWordsOf(race).map((word) => word.toLowerCase())),
    class: words("readerClass", "readerClassMale", "readerClassFemale"),
    label: { race: fields.readerRace ?? "", class: fields.readerClass ?? "" },
  };
}

function envelopeOf(raw: string): Envelope | null {
  const parsed = parseEnvelope(raw);
  return parsed.ok && parsed.value.text !== null && parsed.value.fields.shown === "1" ? parsed.value : null;
}

const listed = (labels: readonly string[]) => [...new Set(labels)].join(", ");

/**
 * What the copies say about each reader word in a row's text; null where they settle nothing, or
 * where the text is no longer what intake wrote from `raw` (a moderator edited it, or a class-word
 * mark put a word back), since a change worked out from `raw` would undo that.
 */
export function judgeReaderWords(
  row: { id: number; raw: string; text: string | null },
  copies: readonly Copy[],
): ReaderJudgement | null {
  const own = envelopeOf(row.raw);
  if (!own || !row.text || normaliseText(detemplated(own) ?? "") !== row.text) return null;
  const words = readerWords(own);
  const pattern = patternOf(own.text!, words);
  if (!pattern) return null;

  const mine = readerOf(own.fields);
  const seen = words.map(() => ({ asWritten: [] as string[], asTheirs: [] as string[] }));
  for (const copy of copies) {
    if (copy.id === row.id) continue;
    const other = envelopeOf(copy.raw);
    const match = other && pattern.exec(other.text!);
    if (!other || !match) continue;
    const theirs = readerOf(other.fields);
    words.forEach((word, index) => {
      const their = theirs[word.kind];
      // A reader of the same class or race sees the same word either way.
      if (their.length === 0 || their.some((one) => mine[word.kind].includes(one))) return;
      const shown = match[index + 1].toLowerCase();
      if (shown === word.word.toLowerCase()) seen[index].asWritten.push(theirs.label[word.kind]);
      else if (their.includes(shown)) seen[index].asTheirs.push(theirs.label[word.kind]);
    });
  }

  const kept = new Set<number>();
  // One finding per word and outcome, however often the line says it.
  const said = new Map<string, { finding: Finding; places: number }>();
  const add = (key: string, finding: Finding) => {
    const known = said.get(key);
    if (known) known.places += 1;
    else said.set(key, { finding, places: 1 });
  };
  words.forEach((word, index) => {
    const { asWritten, asTheirs } = seen[index];
    if (asWritten.length === 0) return;
    if (asTheirs.length > 0) {
      add(`look\u0000${word.word}`, {
        tone: "info",
        message: `Players disagree on "${word.word}": ${listed(asWritten)} saw it as written, ${listed(asTheirs)} saw their own ${word.kind}. Check whether it is the player's ${word.kind} (${word.token}) or part of the line.`,
      });
      return;
    }
    kept.add(index);
    add(`keep\u0000${word.word}`, {
      tone: "fix",
      message: `"${word.word}" is part of the line, not the player's ${word.kind}: ${listed(asWritten)} saw the same word here.`,
    });
  });
  const findings = [...said.values()].map(({ finding, places }) =>
    places === 1 ? finding : { ...finding, message: `${finding.message} (${places} places)` },
  );
  if (findings.length === 0) return null;

  const first = words.find((_, index) => kept.has(index));
  return {
    text: kept.size > 0 ? normaliseText(detemplatedKeeping(own, kept) ?? "") : row.text,
    findings,
    change: first ? { removed: first.token, added: first.word } : undefined,
  };
}
