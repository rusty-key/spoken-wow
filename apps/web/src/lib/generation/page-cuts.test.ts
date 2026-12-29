import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { FFMPEG } from "@/lib/voices/merge";

import { cutPages, joinPages, pageStarts, quietestBefore } from "./page-cuts";
import type { WordStart } from "./word-times";

const said = (text: string): WordStart[] => text.split(/\s+/).map((word, index) => ({ word, start: index }));

describe("joinPages", () => {
  const join = (...pages: string[]) =>
    joinPages(pages.map((lines) => ({ spoken: lines.replace(/\n+/g, " "), lines })), "\n");

  it("runs a page that stops mid-sentence on into the next, and pauses after one that ends", () => {
    expect(join("Morgan was thirty-two when war broke out in", "Lordaeron. He said \"go.\"", "Then he left.")).toBe(
      "Morgan was thirty-two when war broke out in Lordaeron. He said \"go.\"\nThen he left.",
    );
    expect(join("and he hoped", "his wife was well.")).toBe("and he hoped his wife was well.");
  });

  it("pauses after a signature or a heading, which closes a page with no full stop", () => {
    expect(join("Good luck, warrior.\n-Furen Longbeard", "Scorched Spider Fangs")).toBe(
      "Good luck, warrior. -Furen Longbeard\nScorched Spider Fangs",
    );
    expect(join("祝你好运。\n- 弗伦·长须", "烧焦的蜘蛛牙")).toBe("祝你好运。 - 弗伦·长须\n烧焦的蜘蛛牙");
  });
});

describe("pageStarts", () => {
  it("finds each page's first word", () => {
    const pages = ["The war broke out in", "Lordaeron, and he", "went home."];
    expect(pageStarts(pages, said(pages.join(" ")))).toEqual([0, 5, 8]);
  });

  it("keeps its place past a word sent as several", () => {
    const pages = ["He rode to Ahn'Qiraj with the others", "and none of them came back."];
    expect(pageStarts(pages, said("He rode to on key rahj with the others and none of them came back."))).toEqual([0, 9]);
  });

  it("keeps a respelled first word whole in its own page", () => {
    const pages = ["He rode for many days to", "Ahn'Qiraj with all the others."];
    expect(pageStarts(pages, said("He rode for many days to on key rahj with all the others."))).toEqual([0, 6]);
  });

  it("places Chinese pages, timed in pieces that follow no spaces", () => {
    const words = ["战争", "爆发", "了。", "他", "回到", "家乡。"].map((word, index) => ({ word, start: index }));
    expect(pageStarts(["战争爆发了。", "他回到家乡。"], words)).toEqual([0, 3]);
  });

  it("refuses a break inside one timed piece, which would move words to the other page", () => {
    const words = ["战争", "爆发", "了。他", "回到", "家乡。"].map((word, index) => ({ word, start: index }));
    expect(pageStarts(["战争爆发了。", "他回到家乡。"], words)).toBeNull();
  });

  it("refuses words that are not these pages'", () => {
    expect(pageStarts(["one two three", "four five six"], said("alpha beta gamma delta epsilon zeta"))).toBeNull();
  });
});

describe("quietestBefore", () => {
  const RATE = 1000;
  const loud = (samples: Int16Array, from: number, to: number) => {
    for (let i = from; i < to; i++) samples[i] = i % 2 ? 8000 : -8000;
  };

  it("cuts in the dip between two words run together", () => {
    const samples = new Int16Array(2000);
    loud(samples, 0, 960);
    loud(samples, 1000, 2000);
    const cut = quietestBefore(samples, RATE, 1, 0.5);
    expect(cut).toBeGreaterThanOrEqual(0.96);
    expect(cut).toBeLessThanOrEqual(1);
  });

  it("leaves a real pause on the page before", () => {
    const samples = new Int16Array(3000);
    loud(samples, 0, 1000);
    loud(samples, 2000, 3000);
    const cut = quietestBefore(samples, RATE, 2, 0.5);
    expect(cut).toBeGreaterThan(1.95);
    expect(cut).toBeLessThanOrEqual(2);
  });
});

describe("cutPages", () => {
  it("cuts the audio where the page starts and times its words from there", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "spoken-page-cuts-test-"));
    try {
      const book = path.join(dir, "book.mp3");
      // A tone, a tenth of a second of silence, a tone.
      execFileSync(FFMPEG, [
        "-v", "error", "-f", "lavfi", "-i", "sine=f=440:r=44100:d=4",
        "-af", "volume=0:enable='between(t,1.9,2)'", "-b:a", "128k", book,
      ]);
      const words = [0, 1, 2, 3].map((start) => ({ word: `w${start}`, start }));
      const [first, second] = await cutPages(readFileSync(book), words, [0, 2]);

      const seconds = (audio: Buffer) => {
        const file = path.join(dir, "page.mp3");
        writeFileSync(file, audio);
        return execFileSync(FFMPEG, ["-v", "error", "-i", file, "-f", "s16le", "-ac", "1", "-ar", "44100", "-"], {
          maxBuffer: 1 << 26,
        }).length / 88200;
      };
      expect(seconds(first.audio)).toBeCloseTo(1.98, 1);
      expect(seconds(second.audio)).toBeCloseTo(2.02, 1);
      expect(first.words.map((word) => word.word)).toEqual(["w0", "w1"]);
      expect(second.words.map((word) => word.word)).toEqual(["w2", "w3"]);
      expect(second.words[0].start).toBeLessThan(0.1);
      expect(second.words[1].start - second.words[0].start).toBeCloseTo(1, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
