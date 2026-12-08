import { describe, expect, it } from "vitest";

import { decodeIcon, encodeIcon, ICON_SIZE, iconBytes } from "./tga";

const pixels = () => {
  const rgba = new Uint8Array(ICON_SIZE * ICON_SIZE * 4);
  for (let i = 0; i < rgba.length; i++) rgba[i] = (i * 7) % 256;
  return rgba;
};

describe("pack icon TGA", () => {
  it("writes what the game loads: 128x128, 32-bit, uncompressed, bottom-up", () => {
    const tga = encodeIcon(pixels());
    expect(tga.length).toBe(iconBytes(128));
    expect([...tga.subarray(0, 18)]).toEqual([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128, 0, 128, 0, 32, 8]);
  });

  it("stores the top row last and each pixel as BGRA", () => {
    const rgba = new Uint8Array(ICON_SIZE * ICON_SIZE * 4);
    rgba.set([1, 2, 3, 4], 0);
    const tga = encodeIcon(rgba);
    const lastRow = 18 + (ICON_SIZE - 1) * ICON_SIZE * 4;
    expect([...tga.subarray(lastRow, lastRow + 4)]).toEqual([3, 2, 1, 4]);
  });

  it("reads back what it wrote", () => {
    const rgba = pixels();
    expect(decodeIcon(encodeIcon(rgba))).toEqual({ size: 128, rgba });
  });

  it("reads an icon set at 64x64 before icons grew", () => {
    const tga = new Uint8Array(iconBytes(64));
    tga.set([2], 2);
    tga.set([64, 0, 64, 0, 32, 8], 12);
    expect(decodeIcon(tga)?.size).toBe(64);
  });

  it("refuses any other file", () => {
    const tga = encodeIcon(pixels());
    expect(decodeIcon(tga.subarray(1))).toBeNull();
    const rle = tga.slice();
    rle[2] = 10;
    expect(decodeIcon(rle)).toBeNull();
    const odd = tga.slice();
    odd[12] = odd[14] = 100;
    expect(decodeIcon(odd)).toBeNull();
    expect(() => encodeIcon(new Uint8Array(10))).toThrow();
  });
});
