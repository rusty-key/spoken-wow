/**
 * Cutting one reading of several pages back into its pages: at each page's first word among the
 * words the provider timed, in the quietest moment just before it.
 */
import "server-only";

import { decode, encodeMp3, RATE } from "@/lib/infill/audio";

import { bare, type WordStart } from "./word-times";

/** What a cut page is recorded as: above the 128 kbps it came as, since this encodes it again. */
const CUT_FORMAT = "mp3_44100_192";
const BITRATE = "192k";

const SENTENCE_END = /[.!?…。！？:：]["'”’»)\]」』]*$/u;
const LOWERCASE_START = /^[^\p{L}]*\p{Ll}/u;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/**
 * Whether a page stops mid-sentence. No closing punctuation is not enough: about half of such pages
 * end in a signature, a rank or a heading, which a short last line gives away. Every English last
 * line of 40 characters or fewer was one, and every Chinese one of 20.
 */
function runsOn(page: string, next: string): boolean {
  if (SENTENCE_END.test(page)) return false;
  if (LOWERCASE_START.test(next)) return true;
  const last = page.slice(page.lastIndexOf("\n") + 1);
  return last.length > (CJK.test(last) ? 20 : 40);
}

/** A page as it is sent, and with its own line breaks, which say how it ends. */
export type PageText = { spoken: string; lines: string };

/**
 * Several pages as one text. A page that stops mid-sentence runs on into the next, or the
 * narrator would end the sentence there; any other gets `pause`, the layout's paragraph break.
 */
export function joinPages(pages: readonly PageText[], pause: string): string {
  return pages
    .map(({ spoken, lines }, i) => {
      const next = pages[i + 1];
      return next ? spoken + (runsOn(lines, next.lines) ? " " : pause) : spoken;
    })
    .join("");
}

/** Chinese, Japanese and Korean go by character: fish.audio's segments do not follow their spaces. */
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

function tokens(word: string): string[] {
  return bare(word).match(TOKEN) ?? [];
}

/**
 * For each expected token, the heard token it lines up with, or -1, by the fewest edits. Counting
 * words will not do, because a pronunciation rule may send one as two.
 */
function lineUp(expected: readonly string[], heard: readonly string[]): Int32Array {
  const width = heard.length + 1;
  // 0 both advance, 1 the expected token was not heard, 2 the heard token was not expected.
  const moves = new Uint8Array((expected.length + 1) * width);
  let above = Int32Array.from({ length: width }, (_, j) => j);
  moves.fill(2, 1, width);
  for (let i = 1; i <= expected.length; i++) {
    const row = new Int32Array(width);
    row[0] = i;
    moves[i * width] = 1;
    for (let j = 1; j < width; j++) {
      const both = above[j - 1] + (expected[i - 1] === heard[j - 1] ? 0 : 1);
      const missed = above[j] + 1;
      const extra = row[j - 1] + 1;
      row[j] = Math.min(both, missed, extra);
      moves[i * width + j] = row[j] === both ? 0 : row[j] === missed ? 1 : 2;
    }
    above = row;
  }
  const at = new Int32Array(expected.length).fill(-1);
  for (let i = expected.length, j = heard.length; i > 0 || j > 0; ) {
    const move = moves[i * width + j];
    if (move === 0) at[--i] = --j;
    else if (move === 1) i--;
    else j--;
  }
  return at;
}

/** The tokens looked at on either side of a page's start, and the share that must be recognised. */
const NEARBY = 6;
const RECOGNISED = 0.5;

/**
 * The index in `words` of each page's first word, or null when a page cannot be placed. A wrong
 * place would put one page's words in another's audio, so an unclear one is refused.
 */
export function pageStarts(pages: readonly string[], words: readonly WordStart[]): number[] | null {
  const expected: string[] = [];
  const firsts: number[] = [];
  for (const page of pages) {
    firsts.push(expected.length);
    expected.push(...page.split(/\s+/).flatMap(tokens));
  }
  const heard: string[] = [];
  const wordOf: number[] = [];
  words.forEach(({ word }, index) => {
    for (const token of tokens(word)) {
      heard.push(token);
      wordOf.push(index);
    }
  });
  const at = lineUp(expected, heard);
  const same = (i: number) => at[i] >= 0 && heard[at[i]] === expected[i];

  const starts = [0];
  for (const first of firsts.slice(1)) {
    if (first === 0 || first >= expected.length) return null;
    const from = Math.max(0, first - NEARBY);
    const to = Math.min(expected.length, first + NEARBY);
    let recognised = 0;
    for (let i = from; i < to; i++) if (same(i)) recognised++;
    if (recognised < (to - from) * RECOGNISED) return null;
    // Next to a word heard as written, so a respelling on the other side of the break falls
    // whole into its own page.
    const token = same(first - 1) ? at[first - 1] + 1 : at[first];
    if (token < 0 || token >= heard.length) return null;
    const start = wordOf[token];
    // fish.audio may time characters from both pages as one piece, which no cut can part.
    if (start === wordOf[token - 1]) return null;
    if (start <= starts[starts.length - 1]) return null;
    starts.push(start);
  }
  return starts;
}

/**
 * How far before a word's stated start the cut may fall. Never after it: a word that opens on a
 * soft sound, the "s" of "someday", is at its quietest there and would lose it to the page before.
 */
const BEFORE_SEC = 0.15;
const FRAME_SEC = 0.02;
const HOP_SEC = 0.005;
/** Two frames this close in level are equally quiet: 1 dB. Looser, and a shallow dip is overshot. */
const AS_QUIET = 1.12;

/**
 * The last of the quietest moments before the word at `start`, in seconds, so a real pause stays
 * on the page before. No nearer the word at `previous` than halfway: a dip there is that word's own.
 */
export function quietestBefore(samples: Int16Array, rate: number, start: number, previous: number): number {
  const frame = 2 * Math.round((FRAME_SEC * rate) / 2);
  const hop = Math.round(HOP_SEC * rate);
  const from = Math.max(0, Math.round(Math.max((previous + start) / 2, start - BEFORE_SEC) * rate));
  const to = Math.min(samples.length - frame, Math.round(start * rate) - frame / 2);
  const levels: number[] = [];
  for (let at = from; at <= to; at += hop) {
    let sum = 0;
    for (let i = at; i < at + frame; i++) sum += samples[i] * samples[i];
    levels.push(Math.sqrt(sum / frame));
  }
  if (levels.length === 0) return start;
  const quiet = Math.max(1, Math.min(...levels)) * AS_QUIET;
  const last = levels.findLastIndex((level) => level <= quiet);
  return (from + last * hop + frame / 2) / rate;
}

/** Long enough that a cut through sound does not click, too short to hear as a fade. */
const FADE = Math.round(0.008 * RATE);

export type CutPage = {
  audio: Buffer;
  words: WordStart[];
  /** What it was encoded as, or null for the audio as it came. */
  outputFormat: string | null;
};

/** `starts` is pageStarts' answer. Each page's words are timed from its own start. */
export async function cutPages(audio: Buffer, words: readonly WordStart[], starts: readonly number[]): Promise<CutPage[]> {
  if (starts.length === 1) return [{ audio, words: [...words], outputFormat: null }];
  const samples = await decode(audio);
  const cuts = [
    0,
    ...starts.slice(1).map((word) => quietestBefore(samples, RATE, words[word].start, words[word - 1].start)),
    samples.length / RATE,
  ];
  const pages: CutPage[] = [];
  for (const [i, first] of starts.entries()) {
    const from = cuts[i];
    const page = samples.slice(Math.round(from * RATE), Math.round(cuts[i + 1] * RATE));
    for (let at = 0; at < Math.min(FADE, page.length); at++) {
      const last = page.length - 1 - at;
      if (i > 0) page[at] = (page[at] * at) / FADE;
      if (i + 1 < starts.length) page[last] = (page[last] * at) / FADE;
    }
    pages.push({
      audio: await encodeMp3(page, BITRATE),
      words: words.slice(first, starts[i + 1]).map(({ word, start }) => ({ word, start: Math.max(0, start - from) })),
      outputFormat: CUT_FORMAT,
    });
  }
  return pages;
}
