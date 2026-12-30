/**
 * Cutting an infilled word into the take it was made for.
 *
 * fish.audio answers with the whole clip, the kept parts passed through its codec. Only the new span
 * is taken from that answer, so the rest of the take stays the recording it was.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

import { withLocalCopy } from "@/lib/takes/bytes";
import { parseSilences } from "@/lib/takes/cuts";
import { FFMPEG, ffmpegError } from "@/lib/voices/merge";

import type { Span } from "./words";

const run = promisify(execFile);

export const RATE = 44100;
/** fish.audio's codec frame, in samples. Positions are rounded to it, and its answer is whole frames. */
export const FRAME = 2048;
/** Long enough to hide a step between the two recordings, short enough to blend no sound of a word. */
const FADE = Math.round(0.015 * RATE);

const frameOf = (seconds: number) => Math.round((seconds * RATE) / FRAME);

/** A span in frames, which never end past the clip. */
export function framesOf({ start, end }: Span, samples: number): { prefix: number; suffix: number } {
  return { prefix: frameOf(start), suffix: Math.min(frameOf(end), Math.ceil(samples / FRAME)) };
}

/** `take` with its frames `prefix` to `suffix` replaced by the ones of `answer`, joined by short fades. */
export function patch(take: Int16Array, answer: Int16Array, { prefix, suffix }: { prefix: number; suffix: number }): Int16Array {
  const from = Math.min(prefix * FRAME, take.length);
  const to = Math.min(suffix * FRAME, take.length);
  const keptFrames = Math.ceil(take.length / FRAME) - suffix;
  const middle = answer.slice(from, answer.length - keptFrames * FRAME);
  if (middle.length === 0) throw new Error("fish.audio returned no audio for the new words");
  const fade = Math.min(FADE, middle.length >> 1);
  for (let i = 0; i < fade; i++) {
    const weight = i / fade;
    if (from > 0 && from + i < take.length) middle[i] = Math.round(take[from + i] * (1 - weight) + middle[i] * weight);
    const last = middle.length - 1 - i;
    if (to < take.length && to - 1 - i >= 0) middle[last] = Math.round(take[to - 1 - i] * (1 - weight) + middle[last] * weight);
  }
  const out = new Int16Array(from + middle.length + (take.length - to));
  out.set(take.subarray(0, from), 0);
  out.set(middle, from);
  out.set(take.subarray(to), from + middle.length);
  return out;
}

/** Mono 16-bit PCM as a WAV file, which is sent to fish.audio so its timeline is the samples' own. */
export function wavOf(samples: Int16Array): Buffer {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

async function ffmpeg<T>(input: Buffer, what: string, work: (file: string, dir: string) => Promise<T>): Promise<T> {
  try {
    return await withLocalCopy(input, "in", (file) => work(file, path.dirname(file)));
  } catch (error) {
    throw ffmpegError(error, what);
  }
}

export function decode(audio: Buffer): Promise<Int16Array> {
  return ffmpeg(audio, "decoding the clip", async (file, dir) => {
    const out = path.join(dir, "out.pcm");
    await run(FFMPEG, ["-v", "error", "-i", file, "-ac", "1", "-ar", String(RATE), "-f", "s16le", out]);
    const bytes = await fs.readFile(out);
    // Copied: a small file's Buffer sits in Node's shared pool, at an offset Int16Array may refuse.
    return new Int16Array(new Uint8Array(bytes).buffer);
  });
}

/** Mono mp3, at the 128 kbps a provider's take comes at unless told otherwise. */
export function encodeMp3(samples: Int16Array, bitrate = "128k"): Promise<Buffer> {
  return ffmpeg(wavOf(samples), "encoding the clip", async (file, dir) => {
    const out = path.join(dir, "out.mp3");
    await run(FFMPEG, ["-v", "error", "-i", file, "-c:a", "libmp3lame", "-b:a", bitrate, out]);
    return fs.readFile(out);
  });
}

/** Lossless, for audio that is cut and encoded again later. */
export function encodeFlac(samples: Int16Array): Promise<Buffer> {
  return ffmpeg(wavOf(samples), "keeping the clip", async (file, dir) => {
    const out = path.join(dir, "out.flac");
    await run(FFMPEG, ["-v", "error", "-i", file, "-c:a", "flac", out]);
    return fs.readFile(out);
  });
}

/** Pauses long enough to follow a word: a shorter one is a stop inside it. */
export function silencesOf(samples: Int16Array): Promise<[number, number][]> {
  return ffmpeg(wavOf(samples), "measuring the clip's pauses", async (file) => {
    const { stderr } = await run(FFMPEG, ["-hide_banner", "-i", file, "-af", "silencedetect=noise=-38dB:d=0.1", "-f", "null", "-"]);
    return parseSilences(stderr);
  });
}

/** A word's time comes this long after its first sound at least, and that sound's lead-in this long before at most. */
const [LATEST, EARLIEST] = [0.06, 0.2];
const LOUDNESS_STEP = Math.round(0.01 * RATE);

/**
 * Where each word can be cut from the one before: the quietest moment ahead of its first sound. At
 * the word's own time the "tr" of "traveler" has been said, and "orc" put there is heard as "trorc".
 */
export function startsOf(samples: Int16Array, times: readonly number[]): number[] {
  const energyAt = (centre: number) =>
    samples.subarray(Math.max(0, centre - LOUDNESS_STEP), centre + LOUDNESS_STEP).reduce((sum, sample) => sum + sample * sample, 0);
  return times.map((time, word) => {
    if (word === 0) return 0;
    const from = Math.max(time - EARLIEST, times[word - 1]);
    let quietest = Math.round(Math.max(from, time - LATEST) * RATE);
    let least = energyAt(quietest);
    for (let at = quietest - LOUDNESS_STEP; at >= from * RATE; at -= LOUDNESS_STEP) {
      const energy = energyAt(at);
      if (energy < least) [quietest, least] = [at, energy];
    }
    return quietest / RATE;
  });
}
