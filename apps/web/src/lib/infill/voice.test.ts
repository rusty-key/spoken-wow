/** A variant's cut and what is sent for it. ffmpeg is real; fish.audio is not. */
import { decode as unpack } from "@msgpack/msgpack";
import { beforeEach, expect, it, vi } from "vitest";

import type { CorpusLine } from "@/lib/corpus";

import { decode, encodeMp3, FRAME, RATE, wavOf } from "./audio";
import type { InfillTake } from "./store";

vi.mock("server-only", () => ({}));

let audio: Buffer | null;
const kept = new Map<string, Buffer>();
vi.mock("@/lib/voice-design/sources", () => ({ lineTake: async () => audio }));
vi.mock("@/lib/voice-design/audio", () => ({
  keepDesignAudio: async (data: Buffer) => {
    kept.set("master", data);
    return "master";
  },
}));

const { inFullLine, makeVariant, measureTake } = await import("./voice");

/** A tone, silent in the pauses given. */
function tone(seconds: number, pauses: [number, number][]): Int16Array {
  return new Int16Array(Math.round(seconds * RATE)).map((_, i) =>
    pauses.some(([start, end]) => i >= start * RATE && i < end * RATE) ? 0 : 6000 * Math.sin(i / 20),
  );
}

const take: InfillTake = {
  line: { originalText: "Go now. Bring me a $c, and hurry to the mill.", playerGender: null } as CorpusLine,
  shown: "Go now. Bring me a adventurer, and hurry to the mill.",
  version: 4,
  wordTimes: [0, 0.4, 1.5, 1.8, 2, 2.1, 3.2, 3.5, 3.8, 4, 4.2],
};

let heard: string;
type Sent = { audio: Uint8Array; transcript?: string; prefix_frames: number; suffix_frames: number };
let sent: Sent[];
/** Answers infill with the span replaced by `frames` silent ones, and a transcription with `heard`. */
let frames: number;
const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
  const body = unpack(init!.body as Uint8Array) as Sent;
  if (String(url).endsWith("/v1/asr")) return Response.json({ text: heard });
  sent.push(body);
  const total = Math.ceil((await decode(Buffer.from(body.audio))).length / FRAME);
  return new Response(new Uint8Array(wavOf(new Int16Array((total - body.suffix_frames + body.prefix_frames + frames) * FRAME))));
});
const options = { apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch };

beforeEach(async () => {
  // The last two are the quiet before "a" and before "adventurer".
  audio = await encodeMp3(tone(5, [[0.8, 1.45], [2.8, 3.15], [1.86, 1.9], [2, 2.04]]));
  heard = "Bring me a warrior.";
  sent = [];
  frames = 10;
  kept.clear();
  fetchImpl.mockClear();
});

async function phraseOf(of: InfillTake) {
  const measured = await measureTake(of, [1.12]);
  if (measured.blocked !== null) throw new Error(measured.blocked);
  return measured.phrases[0];
}

it("sends the phrase's sentence alone, and keeps what it needs to cut it again", async () => {
  const phrase = await phraseOf(take);
  expect(phrase).toMatchObject({ piece: 1, start: 1.12, window: { start: 1.12, from: 2, to: 11 } });
  expect(phrase.end).toBeCloseTo(2.97, 1);
  const answer = await makeVariant(take, phrase, { race: null, class: "warrior" }, options);
  if (!answer.ok) throw new Error(answer.failure.message);
  expect(sent).toHaveLength(1);
  expect(sent[0].transcript).toBe("Bring me a warrior, and hurry to the mill.");
  expect(answer.made).toMatchObject({ said: "Bring me a warrior, and hurry to the mill.", masterSha256: "master", flag: null });
  expect(answer.made.spans).toMatchObject([{ from: 5, to: 6, words: "warrior," }]);
  // Before the word's time, 2.1: by then its first sound has been said.
  expect(answer.made.spans[0].start).toBeCloseTo(2.02, 1);
  expect(answer.made.spans[0].start).toBeLessThan(2.05);

  // What was said besides the word is the take's own, and the phrase grew by what the word did.
  const master = await decode(kept.get("master")!);
  const original = (await decode(audio!)).length / RATE;
  const grown = answer.made.lengthSec - (phrase.end - phrase.start);
  expect(master.length / RATE).toBeCloseTo(original - 1.12 + grown, 2);
  const line = await decode((await inFullLine(take, phrase, kept.get("master")!))!);
  expect(Math.abs(line.length / RATE - original - grown)).toBeLessThan(0.1);
  expect(line.slice(0, RATE / 2).some((sample) => sample > 4000)).toBe(true);
});

it("says the article again with a word that changes it", async () => {
  const race = { ...take, line: { ...take.line, originalText: take.line.originalText.replace("$c", "$r") }, shown: take.shown.replace("adventurer", "traveler") } as InfillTake;
  heard = "bring me an orc";
  const answer = await makeVariant(race, await phraseOf(race), { race: "orc", class: null }, options);
  expect(sent[0].transcript).toBe("Bring me an orc, and hurry to the mill.");
  expect(answer).toMatchObject({ ok: true, made: { flag: null, spans: [{ from: 4, to: 6, words: "an orc," }] } });
  const { start } = (answer as Extract<typeof answer, { ok: true }>).made.spans[0];
  expect(start).toBeCloseTo(1.88, 1);
  expect(sent[0].prefix_frames).toBe(Math.round(((start - 1.12) * RATE) / FRAME));
});

it("says a race and class that follow each other in one request", async () => {
  const both = {
    ...take,
    line: { ...take.line, originalText: "Go now. Bring me $r $c, and hurry to the mill." },
    shown: "Go now. Bring me traveler adventurer, and hurry to the mill.",
  } as InfillTake;
  heard = "bring me orc warrior";
  const answer = await makeVariant(both, await phraseOf(both), { race: "orc", class: "warrior" }, options);
  expect(sent.map(({ transcript }) => transcript)).toEqual(["Bring me orc warrior, and hurry to the mill."]);
  expect(answer).toMatchObject({ ok: true, made: { flag: null, spans: [{ from: 4, to: 6, words: "orc warrior," }] } });
});

it("cuts the race out with the class where only the class is said", async () => {
  const both = {
    ...take,
    line: { ...take.line, originalText: "Go now. Bring me $r $c, and hurry to the mill." },
    shown: "Go now. Bring me traveler adventurer, and hurry to the mill.",
  } as InfillTake;
  const answer = await makeVariant(both, await phraseOf(both), { race: null, class: "warrior" }, options);
  expect(sent.map(({ transcript }) => transcript)).toEqual(["Bring me warrior, and hurry to the mill."]);
  expect(answer).toMatchObject({ ok: true, made: { flag: null, spans: [{ from: 4, to: 6, words: "warrior," }] } });
  const { start } = (answer as Extract<typeof answer, { ok: true }>).made.spans[0];
  expect(start).toBeLessThan(both.wordTimes![4]);
});

it("flags a word that is missing, too long, or could not be checked", async () => {
  const phrase = await phraseOf(take);
  const flagOf = async () => {
    const answer = await makeVariant(take, phrase, { race: null, class: "warrior" }, options);
    return answer.ok && answer.made.flag;
  };
  heard = "Bring me a worrier";
  expect(await flagOf()).toMatch(/without “warrior”/);
  frames = 100;
  expect(await flagOf()).toMatch(/last 4\.\d s/);
  frames = 10;
  const answer = fetchImpl.getMockImplementation()!;
  fetchImpl.mockImplementation(async (url, init) => (String(url).endsWith("/v1/asr") ? new Response("down", { status: 500 }) : answer(url, init)));
  expect(await flagOf()).toMatch(/could not be checked/);
  fetchImpl.mockImplementation(answer);
});

it("keeps nothing when fish.audio refuses", async () => {
  const phrase = await phraseOf(take);
  fetchImpl.mockResolvedValueOnce(Response.json({ message: "no credit" }, { status: 402 }));
  expect(await makeVariant(take, phrase, { race: null, class: "mage" }, options)).toMatchObject({ ok: false, failure: { kind: "quota" } });
  expect(kept.size).toBe(0);
});

it("says why a take cannot be measured", async () => {
  expect(await measureTake({ ...take, wordTimes: null }, [])).toMatchObject({ blocked: expect.stringMatching(/word times/) });
  expect(await measureTake({ ...take, shown: "Go away." }, [])).toMatchObject({ blocked: expect.stringMatching(/other words/) });
  expect(await measureTake({ ...take, wordTimes: take.wordTimes!.map((time) => time * 3) }, [])).toMatchObject({ blocked: expect.stringMatching(/do not fit/) });
  audio = null;
  expect(await measureTake(take, [])).toMatchObject({ blocked: expect.stringMatching(/not kept/) });
});
