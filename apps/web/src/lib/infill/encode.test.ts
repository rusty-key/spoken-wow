/** The pieces and variants a pack ships. ffmpeg and oggenc are real. */
import { execFileSync } from "node:child_process";

import { expect, it, vi } from "vitest";

import { decode, encodeFlac, encodeMp3, RATE } from "./audio";
import type { Phrase } from "./phrases";

vi.mock("server-only", () => ({}));

const { encodePieces, encodeVariant, withTake } = await import("./encode");

const tools = (() => {
  try {
    execFileSync("oggenc", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const LEVEL = "ogg-q0-44k-level";
/** A tone `loud` at each second it is given for. */
const tone = (...loud: number[]) => new Int16Array(loud.length * RATE).map((_, i) => loud[Math.floor(i / RATE)] * Math.sin(i / 20));
const levelOf = async (ogg: Buffer) => {
  const samples = await decode(ogg);
  const middle = samples.slice(samples.length / 4, (samples.length * 3) / 4);
  return Math.sqrt(middle.reduce((sum, each) => sum + each * each, 0) / middle.length);
};

it.skipIf(!tools)("cuts a take around its phrase and keeps the pieces its pack already has", async () => {
  const master = await encodeMp3(tone(3000, 3000, 3000, 3000));
  const kept = (encodedSha256: string, lengthSec: number) => ({ encodedSha256, bytes: 1, lengthSec });
  const [first, before, phrase] = await withTake(master, LEVEL, (take) => encodePieces(take, [1.004, 2], [kept("one", 1), kept("two", 3.05)]));
  expect(first).toEqual(kept("one", 1));
  expect(before).toMatchObject({ lengthSec: expect.closeTo(0.996, 2) });
  expect(phrase).toMatchObject({ lengthSec: expect.closeTo(2.05, 1) });
  expect(await withTake(master, LEVEL, (take) => encodePieces(take, [], []))).toEqual([]);
});

it.skipIf(!tools)("cuts a variant's phrase out at the take's own volume", async () => {
  // Quiet where the phrase is: levelled alone, it would come out as loud as the rest.
  const master = await encodeMp3(tone(6000, 6000, 1500, 6000));
  const phrase = { piece: 1, start: 2, end: 3, kinds: ["race"], placeholders: [0], window: { start: 1, end: 3, from: 0, to: 4 } } satisfies Phrase;
  const patched = await encodeFlac(tone(6000, 1500, 1500));
  const variant = await withTake(master, LEVEL, (take) => encodeVariant(take, patched, phrase, 2));
  expect(variant.lengthSec).toBeCloseTo(2, 2);
  const [, base] = await withTake(master, LEVEL, (take) => encodePieces(take, [2, 3], []));
  if (!("data" in base)) throw new Error("the phrase was not encoded");
  const louder = (await levelOf(variant.data)) / (await levelOf(base.data));
  expect(louder).toBeGreaterThan(0.8);
  expect(louder).toBeLessThan(1.25);
});
