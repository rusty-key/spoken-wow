import "server-only";

import { decodePng } from "./png";
import { encodeIcon, ICON_SIZE, SOURCE_SIZE } from "./tga";

/** The game file made from a SOURCE_SIZE PNG; throws for any other image. */
export function iconFromSource(png: Uint8Array): Uint8Array {
  const { width, height, rgba } = decodePng(png);
  if (width !== SOURCE_SIZE || height !== SOURCE_SIZE) throw new Error(`an icon's source is ${SOURCE_SIZE}x${SOURCE_SIZE}, not ${width}x${height}`);
  return encodeIcon(shrink(rgba, SOURCE_SIZE, ICON_SIZE));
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
