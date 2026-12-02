/**
 * A pack's icon as the game loads it: square, 32-bit, uncompressed, rows bottom-up. Browser-safe:
 * the release page decodes one to show it.
 */

/** The edge an icon is stored at. Icons set before it grew are 64 pixels, and still load. */
export const ICON_SIZE = 128;

export const ICON_RGBA_BYTES = ICON_SIZE * ICON_SIZE * 4;

/** The edge an icon's source image is kept at, so a later, larger size can be made from it. */
export const SOURCE_SIZE = 512;

const HEADER = 18;
const SIZES = [64, ICON_SIZE];

/** The length of an icon file at `size`, which the schema checks too. */
export const iconBytes = (size: number) => HEADER + size * size * 4;

/** RGBA top-down to the file's BGRA bottom-up, and back: the change undoes itself. */
function flip(size: number, from: Uint8Array, fromAt: number, to: Uint8Array, toAt: number) {
  const row = size * 4;
  for (let y = 0; y < size; y++) {
    const a = fromAt + y * row;
    const b = toAt + (size - 1 - y) * row;
    for (let x = 0; x < row; x += 4) {
      to[b + x] = from[a + x + 2];
      to[b + x + 1] = from[a + x + 1];
      to[b + x + 2] = from[a + x];
      to[b + x + 3] = from[a + x + 3];
    }
  }
}

/** `rgba` is ICON_SIZE rows of RGBA, top row first, as a canvas's getImageData gives them. */
export function encodeIcon(rgba: Uint8Array): Uint8Array {
  if (rgba.length !== ICON_RGBA_BYTES) throw new Error(`an icon is ${ICON_RGBA_BYTES} bytes of RGBA, not ${rgba.length}`);
  const out = new Uint8Array(iconBytes(ICON_SIZE));
  // Uncompressed true-colour; 32 bits; descriptor 0x08: 8 alpha bits, origin bottom-left. A
  // top-down file loads upside down rather than failing.
  out[2] = 2;
  out[12] = ICON_SIZE;
  out[14] = ICON_SIZE;
  out[16] = 32;
  out[17] = 0x08;
  flip(ICON_SIZE, rgba, 0, out, HEADER);
  return out;
}

/** encodeIcon's file back to RGBA, top row first, with its edge; null for any other file. */
export function decodeIcon(tga: Uint8Array): { size: number; rgba: Uint8Array } | null {
  const size = tga[12];
  if (!SIZES.includes(size) || tga[14] !== size || tga[13] !== 0 || tga[15] !== 0) return null;
  if (tga.length !== iconBytes(size) || tga[2] !== 2 || tga[16] !== 32 || tga[17] !== 0x08) return null;
  const rgba = new Uint8Array(size * size * 4);
  flip(size, tga, HEADER, rgba, 0);
  return { size, rgba };
}

/**
 * A square image `from` pixels wide shrunk to `to`, each pixel the average of the block it
 * covers. Averaged by alpha, or a transparent pixel's colour would bleed a dark rim into the edge.
 */
export function shrink(rgba: Uint8Array, from: number, to: number): Uint8Array {
  if (from % to !== 0) throw new Error(`${from} pixels do not shrink evenly to ${to}`);
  const block = from / to;
  const out = new Uint8Array(to * to * 4);
  for (let y = 0; y < to; y++) {
    for (let x = 0; x < to; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let dy = 0; dy < block; dy++) {
        for (let dx = 0; dx < block; dx++) {
          const i = ((y * block + dy) * from + x * block + dx) * 4;
          const alpha = rgba[i + 3];
          r += rgba[i] * alpha;
          g += rgba[i + 1] * alpha;
          b += rgba[i + 2] * alpha;
          a += alpha;
        }
      }
      const o = (y * to + x) * 4;
      if (a > 0) out.set([Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / (block * block))], o);
    }
  }
  return out;
}
