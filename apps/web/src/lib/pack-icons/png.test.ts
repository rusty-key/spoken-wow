import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { decodePng, pngSize } from "./png";
import { pngOf, solid } from "./testing";
import { shrink } from "./tga";

const ART = join(__dirname, "../../../../../pipelines/places/assets/spoken-zones-deDE-512.png");

describe("pack icon PNG", () => {
  it("reads back the pixels it was given", () => {
    const rgba = solid(4, [10, 20, 30, 40]);
    expect(decodePng(pngOf(rgba, 4))).toEqual({ width: 4, height: 4, rgba });
  });

  it("reads the repo's artwork, every row filter included", () => {
    const art = readFileSync(ART);
    expect(pngSize(art)).toEqual({ width: 512, height: 512 });
    const { rgba } = decodePng(art);
    // The badge's corner is clear; its middle is not.
    expect(rgba[3]).toBe(0);
    expect(rgba[(256 * 512 + 256) * 4 + 3]).toBe(255);
  });

  it("refuses a file that is not a PNG", () => {
    expect(pngSize(Buffer.from("GIF89a and so on, long enough"))).toBeNull();
    expect(() => decodePng(Buffer.from("not a png at all, really not"))).toThrow();
  });
});

describe("shrink", () => {
  it("averages each block, by alpha, so a clear pixel lends no colour", () => {
    const rgba = new Uint8Array(2 * 2 * 4);
    rgba.set([200, 100, 0, 255], 0);
    rgba.set([0, 0, 0, 0], 4);
    rgba.set([200, 100, 0, 255], 8);
    rgba.set([0, 0, 0, 0], 12);
    expect([...shrink(rgba, 2, 1)]).toEqual([200, 100, 0, 128]);
  });

  it("refuses a size that does not divide evenly", () => {
    expect(() => shrink(new Uint8Array(3 * 3 * 4), 3, 2)).toThrow();
  });
});
