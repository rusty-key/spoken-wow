/**
 * A pack's icon as the game loads it: 64x64, 32-bit, uncompressed, rows bottom-up. Browser-safe:
 * the release page decodes one to show it.
 */

export const ICON_SIZE = 64;

const HEADER = 18;
const PIXELS = ICON_SIZE * ICON_SIZE * 4;

/** The length of every icon file, which the schema checks too. */
export const ICON_TGA_BYTES = HEADER + PIXELS;

/** `rgba` is ICON_SIZE rows of RGBA, top row first, as a canvas's getImageData gives them. */
export function encodeIcon(rgba: Uint8Array): Uint8Array {
  if (rgba.length !== PIXELS) throw new Error(`an icon is ${PIXELS} bytes of RGBA, not ${rgba.length}`);
  const out = new Uint8Array(ICON_TGA_BYTES);
  // Uncompressed true-colour; 32 bits; descriptor 0x08: 8 alpha bits, origin bottom-left. A
  // top-down file loads upside down rather than failing.
  out[2] = 2;
  out[12] = ICON_SIZE;
  out[14] = ICON_SIZE;
  out[16] = 32;
  out[17] = 0x08;
  const row = ICON_SIZE * 4;
  for (let y = 0; y < ICON_SIZE; y++) {
    const from = y * row;
    const to = HEADER + (ICON_SIZE - 1 - y) * row;
    for (let x = 0; x < row; x += 4) {
      out[to + x] = rgba[from + x + 2];
      out[to + x + 1] = rgba[from + x + 1];
      out[to + x + 2] = rgba[from + x];
      out[to + x + 3] = rgba[from + x + 3];
    }
  }
  return out;
}

/** encodeIcon's file back to RGBA, top row first; null for any other file. */
export function decodeIcon(tga: Uint8Array): Uint8Array | null {
  if (tga.length !== ICON_TGA_BYTES || tga[2] !== 2 || tga[16] !== 32 || tga[17] !== 0x08) return null;
  const rgba = new Uint8Array(PIXELS);
  const row = ICON_SIZE * 4;
  for (let y = 0; y < ICON_SIZE; y++) {
    const from = HEADER + (ICON_SIZE - 1 - y) * row;
    const to = y * row;
    for (let x = 0; x < row; x += 4) {
      rgba[to + x] = tga[from + x + 2];
      rgba[to + x + 1] = tga[from + x + 1];
      rgba[to + x + 2] = tga[from + x];
      rgba[to + x + 3] = tga[from + x + 3];
    }
  }
  return rgba;
}
