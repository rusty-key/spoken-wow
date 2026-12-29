/**
 * Cutting one reading of several pages back into its pages.
 *
 * Pages read one request at a time each start in a new tone. Read together they are one
 * performance, and this finds where each page starts in it: first the page's first word among
 * the words the provider timed, then the quietest moment just before that word.
 */
import "server-only";

import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { FFMPEG, ffmpegError } from "@/lib/voices/merge";

import type { WordStart } from "./word-times";

const run = promisify(execFile);

/** What a cut page is recorded as: above the 128 kbps it came as, since this encodes it again. */
export const CUT_FORMAT = "mp3_44100_192";
const BITRATE = "192k";
const RATE = 44100;

/** Ends a sentence, whatever quotes or brackets close after it. */
const SENTENCE_END = /[.!?…。！？:：]["'”’»)\]」』]*$/u;

/**
 * Several pages as one text. A page that stops mid-sentence runs on into the next, or the
 * narrator would end the sentence there; any other gets `pause`, the layout's paragraph break.
 */
export function joinPages(pages: readonly string[], pause: string): string {
  return pages.reduce((text, page) => `${text}${SENTENCE_END.test(text) ? pause : " "}${page}`);
}

/**
 * A text's words as compared: letters and digits only, lowercased. Chinese, Japanese and Korean
 * go one character at a time, because fish.audio's segments do not follow their spaces.
 */
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[^\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

function tokens(word: string): string[] {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").match(TOKEN) ?? [];
}

/**
 * For each expected token, the heard token it lines up with, or -1: the fewest edits between
 * the two. The counts alone will not do, because a pronunciation rule may send one word as two.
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

/** How many tokens either side of a page's start must be recognised, and at least how many of them. */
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
 * Where to cut before the word at `start`, in seconds: the last of the quietest moments around it,
 * and no nearer the word before it (at `previous`) than halfway, where the dip is that word's own.
 * Within a sentence there may be no silence at all, only a dip of a few hundredths of a second.
 * After a real pause the last quiet moment leaves the pause on the page before.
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
const FADE_SEC = 0.008;

const STEP_TIMEOUT_MS = 120_000;

export type CutPage = { audio: Buffer; words: WordStart[] };

/**
 * `audio` cut where `starts` (pageStarts) says each page begins, each page's words timed from its
 * own start. Throws on ffmpeg's failure.
 */
export async function cutPages(audio: Buffer, words: readonly WordStart[], starts: readonly number[]): Promise<CutPage[]> {
  if (starts.length === 1) return [{ audio, words: [...words] }];
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spoken-pages-"));
  const ffmpeg = (args: string[]) =>
    run(FFMPEG, ["-nostdin", "-v", "error", "-y", ...args], { timeout: STEP_TIMEOUT_MS });
  try {
    const source = path.join(dir, "book.mp3");
    const pcm = path.join(dir, "book.pcm");
    const raw = ["-f", "s16le", "-ac", "1", "-ar", String(RATE)];
    await fs.writeFile(source, audio);
    await ffmpeg(["-i", source, ...raw, pcm]);
    const bytes = await fs.readFile(pcm);
    const samples = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);

    const cuts = [
      0,
      ...starts.slice(1).map((word) => quietestBefore(samples, RATE, words[word].start, words[word - 1].start)),
      samples.length / RATE,
    ];
    const pages: CutPage[] = [];
    for (const [i, first] of starts.entries()) {
      const [from, to] = [cuts[i], cuts[i + 1]];
      const out = path.join(dir, `${i}.mp3`);
      const fades = [
        ...(i > 0 ? [`afade=t=in:d=${FADE_SEC}`] : []),
        ...(i + 1 < starts.length ? [`afade=t=out:st=${(to - from - FADE_SEC).toFixed(4)}:d=${FADE_SEC}`] : []),
      ];
      await ffmpeg([
        ...raw, "-ss", from.toFixed(4), "-t", (to - from).toFixed(4), "-i", pcm,
        "-af", fades.join(","), "-c:a", "libmp3lame", "-b:a", BITRATE, out,
      ]);
      pages.push({
        audio: await fs.readFile(out),
        words: words.slice(first, starts[i + 1]).map(({ word, start }) => ({ word, start: Math.max(0, start - from) })),
      });
    }
    return pages;
  } catch (error) {
    throw ffmpegError(error, "cutting the book into pages");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
