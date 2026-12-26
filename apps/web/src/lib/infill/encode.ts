/**
 * A take and its approved variants as their pack ships them. The pieces come out of the whole take, or
 * the whole take with the variant in it, through the profile's filter as measured on the take: a
 * phrase filtered alone would sit at another volume than the pieces around it.
 */
import "server-only";

import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { FFMPEG } from "@/lib/voices/merge";
import { withLocalCopy } from "@/lib/takes/bytes";
import { encodeOggFrom, oggDurationSec } from "@/lib/takes/encode";

import { filterArgs, inputFormat } from "../../../../../scripts/lib/encodings.mjs";
import { decode, wavOf } from "./audio";
import type { Phrase } from "./phrases";
import { withPhrase } from "./voice";

/** A take read once for all that is encoded from it, and the filter its profile measures on it. */
export type Prepared = { whole: Int16Array; filter: string[]; dir: string };

export type Ogg = { data: Buffer; lengthSec: number };
/** A piece the pack already ships. */
export type Shipped = { encodedSha256: string; bytes: number; lengthSec: number };

const oggOf = (data: Buffer): Ogg => {
  const lengthSec = oggDurationSec(data);
  if (!(lengthSec > 0)) throw new Error("an encoded piece has no length");
  return { data, lengthSec };
};

/** Two joins this close are one: a piece's length is its Ogg's, the cut the take's. */
const SAME = 0.01;

/**
 * The take cut at `cuts`, or no pieces where there are none. A piece `sentences` already has is
 * that one: an Ogg encoded again has other bytes, and every player would download it again.
 */
export async function encodePieces(
  { whole, filter, dir }: Prepared,
  cuts: readonly number[],
  sentences: readonly Shipped[],
): Promise<(Ogg | Shipped)[]> {
  if (cuts.length === 0) return [];
  let at = 0;
  const shipped = sentences.map((piece, i) => {
    const start = at;
    at += piece.lengthSec;
    return { piece, start, end: i === sentences.length - 1 ? Infinity : at };
  });
  const bounds = [0, ...cuts, Infinity];
  const file = path.join(dir, "take.wav");
  await fs.writeFile(file, wavOf(whole));
  const pieces: (Ogg | Shipped)[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const [start, end] = [bounds[i], bounds[i + 1]];
    const same = shipped.find((each) => near(each.start, start) && near(each.end, end));
    pieces.push(same?.piece ?? oggOf(await encodeOggFrom(["-i", file, ...filter, ...between(start, end)])));
  }
  return pieces;
}

const near = (a: number, b: number) => a === b || Math.abs(a - b) < SAME;
const between = (start: number, end: number) => ["-ss", start.toFixed(3), ...(end === Infinity ? [] : ["-to", end.toFixed(3)])];

/** One variant's phrase: `lengthSec` long, where the take's was, cut out of `patched`, its window said anew. */
export async function encodeVariant({ whole, filter, dir }: Prepared, patched: Buffer, phrase: Phrase, lengthSec: number): Promise<Ogg> {
  // Its own name: a take's variants are encoded side by side.
  const wav = path.join(dir, `${randomUUID()}.wav`);
  await fs.writeFile(wav, wavOf(withPhrase(whole, phrase, await decode(patched))));
  return oggOf(await encodeOggFrom(["-i", wav, ...filter, ...between(phrase.start, phrase.start + lengthSec)]));
}

export function withTake<T>(master: Buffer, profile: string, work: (prepared: Prepared) => Promise<T>): Promise<T> {
  return withLocalCopy(master, "take", async (source) => {
    const filter = await filterArgs(profile, ["-f", await inputFormat(source), "-i", source], FFMPEG);
    return work({ whole: await decode(master), filter, dir: path.dirname(source) });
  });
}
