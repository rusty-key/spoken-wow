/**
 * A pack's icon as the game loads it: square, 32-bit, uncompressed, rows bottom-up. Browser-safe:
 * the release page decodes one to show it.
 */

/** The edge an icon is stored at. Icons set before it grew are 64 pixels, and still load. */
export const ICON_SIZE = 128;

/** The smallest image an admin may give: smaller would be blown up and blurred. */
export const MIN_SOURCE = ICON_SIZE;

/** The largest file an admin may give, in bytes. */
export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;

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
  const pixels = ICON_SIZE * ICON_SIZE * 4;
  if (rgba.length !== pixels) throw new Error(`an icon is ${pixels} bytes of RGBA, not ${rgba.length}`);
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
