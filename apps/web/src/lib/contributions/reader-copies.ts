/**
 * Whether a class or race word intake swapped is the player's or the line's own, read off other
 * players' rows of the same key and language: copies that read the same once swapped are one row.
 * A gossip key holds a whole NPC, so a copy counts only where it matches this line with the reader
 * words as gaps.
 *
 * Reads `raw`, which never leaves the server.
 */
import { normaliseText } from "@readables-tools/lib/text.mjs";

import { memoOn } from "@/lib/memo";
import { PARTICLE_PAIRS } from "@/lib/player-words";

import type { Finding } from "./checks";
import { parseEnvelope, type Envelope } from "./envelope";
import { detemplated, detemplatedKeeping, raceWordsOf, readerWords, type ReaderWord } from "./reader";

export type Copy = { id: number; raw: string };

export type ReaderJudgement = {
  /** The text with every word the copies show to be the line's own put back as written. */
  text: string;
  findings: Finding[];
  /**
   * The word put back, only where it goes back in one place and its token stands once in the text:
   * the review page marks the token's first occurrence.
   */
  change?: { removed: string; added: string };
};

/** More gaps than this and a copy could match by accident. */
const MOST_WORDS = 6;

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

/**
 * Each gap takes only this row's word or the copy reader's own: an open gap lets a near-miss copy
 * (envelopes are public pastes) backtrack through every split and stall the page.
 */
function patternOf(text: string, words: readonly ReaderWord[], theirs: Reader): RegExp {
  let source = `^${escaped(text.slice(0, words[0].start))}`;
  words.forEach((word, index) => {
    const forms = [...new Set([word.word, ...theirs.forms[word.kind]])].sort((a, b) => b.length - a.length);
    source += `(${forms.map(escaped).join("|")})`;
    source += followingPattern(text.slice(word.end, words[index + 1]?.start ?? text.length));
  });
  return new RegExp(`${source}$`, "su");
}

type Reader = {
  race: string[];
  class: string[];
  /** As the text may write them: as answered, in lower case, and capitalised. */
  forms: Record<ReaderWord["kind"], string[]>;
  label: Record<ReaderWord["kind"], string>;
};

const casings = (word: string) => {
  const lower = word.toLowerCase();
  return [word, lower, lower.charAt(0).toUpperCase() + lower.slice(1)];
};

/** A race includes its short word, which both Skyborne branches show (zhCN 天裔, koKR 스카이본). */
function readerOf(fields: Record<string, string>): Reader {
  const answered = (...keys: string[]) => keys.flatMap((key) => (fields[key] ? [fields[key]] : []));
  const race = answered("readerRace").flatMap(raceWordsOf);
  const classes = answered("readerClass", "readerClassMale", "readerClassFemale");
  return {
    race: race.map((word) => word.toLowerCase()),
    class: classes.map((word) => word.toLowerCase()),
    forms: { race: [...new Set(race.flatMap(casings))], class: [...new Set(classes.flatMap(casings))] },
    label: { race: fields.readerRace ?? "", class: fields.readerClass ?? "" },
  };
}

function envelopeOf(raw: string): Envelope | null {
  const parsed = parseEnvelope(raw);
  return parsed.ok && parsed.value.text !== null && parsed.value.fields.shown === "1" ? parsed.value : null;
}

/** Every row of a key is handed the same copy objects, so each copy is parsed once per load, not once per row. */
const parsedCopyKey = Symbol.for("spoken.reader-copy");

function parsedCopy(copy: Copy): { envelope: Envelope; reader: Reader } | null {
  return memoOn(parsedCopyKey, copy, () => {
    const envelope = envelopeOf(copy.raw);
    return envelope && { envelope, reader: readerOf(envelope.fields) };
  });
}

const listed = (labels: readonly string[]) => [...new Set(labels)].join(", ");

/**
 * Null where the copies settle nothing, or where the text is no longer what intake wrote from `raw`
 * (edited, or a class word marked back), since a change worked out from `raw` would undo that.
 */
export function judgeReaderWords(
  row: { id: number; raw: string; text: string | null },
  copies: readonly Copy[],
): ReaderJudgement | null {
  const own = envelopeOf(row.raw);
  if (!own || !row.text || normaliseText(detemplated(own) ?? "") !== row.text) return null;
  const words = readerWords(own);
  if (words.length === 0 || words.length > MOST_WORDS) return null;

  const seen = words.map(() => ({ asWritten: [] as string[], asTheirs: [] as string[] }));
  for (const copy of copies) {
    if (copy.id === row.id) continue;
    const parsed = parsedCopy(copy);
    if (!parsed) continue;
    const { envelope: other, reader: theirs } = parsed;
    const match = patternOf(own.text!, words, theirs).exec(other.text!);
    if (!match) continue;
    words.forEach((word, index) => {
      const their = theirs[word.kind];
      // A reader the game calls by this word sees it whether it is theirs or the line's own. Read off
      // the word, not the race: the Skyborne branches share the short word but not their full names.
      if (their.length === 0 || their.includes(word.word.toLowerCase())) return;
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

  const one = kept.size === 1 ? words[[...kept][0]] : undefined;
  const only = one && row.text.split(one.token).length === 2 ? one : undefined;
  return {
    text: kept.size > 0 ? normaliseText(detemplatedKeeping(own, kept) ?? "") : row.text,
    findings,
    change: only ? { removed: only.token, added: only.word } : undefined,
  };
}
