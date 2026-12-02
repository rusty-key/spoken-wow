import "server-only";

import { decodePng } from "./png";
import { encodeIcon, ICON_SIZE, shrink, SOURCE_SIZE } from "./tga";

/** The game file made from a SOURCE_SIZE PNG; throws for any other image. */
export function iconFromSource(png: Uint8Array): Uint8Array {
  const { width, height, rgba } = decodePng(png);
  if (width !== SOURCE_SIZE || height !== SOURCE_SIZE) throw new Error(`an icon's source is ${SOURCE_SIZE}x${SOURCE_SIZE}, not ${width}x${height}`);
  return encodeIcon(shrink(rgba, SOURCE_SIZE, ICON_SIZE));
}
