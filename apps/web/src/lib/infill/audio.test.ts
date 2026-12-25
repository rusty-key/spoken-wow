import { describe, expect, it } from "vitest";

import { decode, encodeMp3, FRAME, framesOf, patch, RATE, silencesOf } from "./audio";

const filled = (length: number, value: number) => new Int16Array(length).fill(value);

describe("patch", () => {
  // Ten and a half frames, which fish.audio answers for as eleven.
  const take = filled(FRAME * 10 + FRAME / 2, 100);

  it("takes only the new span from the answer, wherever the padded end falls", () => {
    // Frames 4 to 6 became 3 frames long, so the answer is 12 frames.
    const answer = filled(FRAME * 12, 900);
    answer.fill(500, FRAME * 4, FRAME * 7);
    const out = patch(take, answer, { prefix: 4, suffix: 6 });
    expect(out.length).toBe(take.length + FRAME);
    expect(out.includes(900)).toBe(false);
    expect(out[FRAME * 4 - 1]).toBe(100);
    expect(out[FRAME * 5]).toBe(500);
    expect(out[FRAME * 7]).toBe(100);
  });

  it("keeps nothing after a span that ends the clip, and fades only its start", () => {
    const answer = filled(FRAME * 12, 500);
    const out = patch(take, answer, { prefix: 9, suffix: 11 });
    expect(out.length).toBe(FRAME * 12);
    expect(out[out.length - 1]).toBe(500);
    expect(out[FRAME * 9]).toBe(100);
  });

  it("refuses an answer with no new audio", () => {
    expect(() => patch(take, filled(FRAME * 9, 1), { prefix: 4, suffix: 6 })).toThrow(/no audio/);
  });
});

it("rounds a span to frames and never past the clip", () => {
  expect(framesOf({ start: 1, end: 99 }, RATE * 2)).toEqual({ prefix: 22, suffix: 44 });
});

it("decodes what it encodes, at the same length, and finds its pause", async () => {
  const samples = new Int16Array(RATE * 2);
  for (let i = 0; i < samples.length; i++) if (i < RATE || i > RATE * 1.5) samples[i] = 8000 * Math.sin(i / 20);
  const back = await decode(await encodeMp3(samples));
  expect(Math.abs(back.length - samples.length)).toBeLessThan(1200);
  const [[start, end]] = await silencesOf(samples);
  expect(start).toBeCloseTo(1, 1);
  expect(end).toBeCloseTo(1.5, 1);
});
