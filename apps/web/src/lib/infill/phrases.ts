/**
 * Where a take is cut so that only the words around a race or class are stored once per player.
 *
 * Pure: ./voice measures and cuts the audio. A phrase runs from the pause before its replaced word to
 * the pause after it, inside the word's sentence piece. Replaced words with no pause between them
 * share a phrase.
 */
import type { Kind, Span } from "./words";

/** A part of the take, in seconds and in words: `from` up to `to`. */
export type Window = Span & { from: number; to: number };

export type Phrase = {
  /** Which of the finer pieces it is, from 0. */
  piece: number;
  start: number;
  end: number;
  kinds: Kind[];
  /** Indexes into the take's placeholders. */
  placeholders: number[];
  /** What is sent to fish.audio: the phrase's sentence, and more where it needs context. */
  window: Window;
};

export type Plan = {
  /** The finer pieces' joins: the sentences' and the phrases' edges. */
  cuts: number[];
  /** Pieces, from 0, that carry on the sentence of the piece before. */
  joined: number[];
  phrases: Phrase[];
};

/** The words a placeholder may change, `from` up to `to`, and where they are said. */
export type Replaced = Span & { from: number; to: number; kind: Kind };

export type Measured = {
  replaced: readonly Replaced[];
  /** When each word starts. */
  times: readonly number[];
  /** Pauses long enough not to be a stop inside a word. */
  silences: readonly (readonly [number, number])[];
  /** The joins of the sentence pieces the pack ships today. */
  sentences: readonly number[];
  duration: number;
};

/** A place the take can be cut, and the word that comes after it. */
type Join = { at: number; word: number };

/** A word's time can be this far off the end of the pause before it. */
const TIME_SLACK = 0.2;
/** Nothing shorter is a file of its own: the client starts each piece on a timer. */
const MIN_PIECE = 0.4;
/** What fish.audio asks for on each side of the words it replaces. */
const CONTEXT = 0.75;

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** Each pause that lies between two words, joined in its middle. */
function pausesOf({ silences, times }: Measured): Join[] {
  return silences.flatMap(([start, end]) => {
    const word = times.findIndex((time, i) => i > 0 && time >= start && time <= end + TIME_SLACK);
    return word > 0 ? [{ at: round((start + end) / 2), word }] : [];
  });
}

/** The word a sentence's join comes before: the one whose time is nearest it. */
function wordAt(at: number, times: readonly number[]): number {
  let nearest = 1;
  for (let i = 2; i < times.length; i++) if (Math.abs(times[i] - at) < Math.abs(times[nearest] - at)) nearest = i;
  return nearest;
}

export function planPhrases(measured: Measured): Plan {
  const { replaced, duration, times } = measured;
  const sentences = measured.sentences.map((at) => ({ at, word: wordAt(at, times) }));
  const bounds: Join[] = [{ at: 0, word: 0 }, ...sentences, { at: duration, word: times.length }];
  const pauses = pausesOf(measured);

  const found: { start: number; end: number; own: number[] }[] = [];
  for (const [i, { from, to }] of replaced.entries()) {
    const opens = bounds.filter((join) => join.word <= from).at(-1)!.at;
    const closes = bounds.find((join) => join.word >= to)!.at;
    const start = pauses.filter(({ at, word }) => word <= from && at - opens >= MIN_PIECE).at(-1)?.at ?? opens;
    const end = pauses.find(({ at, word }) => word >= to && at - start >= MIN_PIECE && closes - at >= MIN_PIECE)?.at ?? closes;
    const last = found.at(-1);
    // Phrases that meet can be cut apart; a scrap between them cannot be a file.
    if (last && start !== last.end && start - last.end < MIN_PIECE) {
      last.end = Math.max(last.end, end);
      last.own.push(i);
    } else {
      found.push({ start, end, own: [i] });
    }
  }

  // A phrase that runs over a sentence's edge takes that edge with it.
  const kept = measured.sentences.filter((at) => !found.some(({ start, end }) => at > start && at < end));
  const edges = found.flatMap(({ start, end }) => [start, end]).filter((at) => at > 0 && at < duration);
  const cuts = [...new Set([...kept, ...edges])].sort((a, b) => a - b);
  const starts = [0, ...cuts];
  return {
    cuts,
    joined: starts.flatMap((at, piece) => (piece > 0 && !measured.sentences.includes(at) ? [piece] : [])),
    phrases: found.map(({ start, end, own }) => ({
      piece: starts.indexOf(start),
      start,
      end,
      kinds: (["race", "class"] as const).filter((kind) => own.some((i) => replaced[i].kind === kind)),
      placeholders: own,
      window: windowOf(bounds, start, end, replaced[own[0]].start, replaced[own.at(-1)!].end),
    })),
  };
}

/** The whole sentences around a phrase, more of them until both sides have their context. */
function windowOf(bounds: readonly Join[], start: number, end: number, first: number, last: number): Window {
  const opens = bounds.filter(({ at }) => at <= start && first - at >= CONTEXT).at(-1) ?? bounds[0];
  const closes = bounds.find(({ at }) => at >= end && at - last >= CONTEXT) ?? bounds.at(-1)!;
  return { start: opens.at, end: closes.at, from: opens.word, to: closes.word };
}
