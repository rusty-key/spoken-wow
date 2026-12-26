/** Escapes control bytes too: a raw newline is a syntax error that stops a whole pack loading. */
export function quote(text) {
  return `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    .replace(/[\x00-\x1f\x7f]/g, (char) => `\\${char.charCodeAt(0).toString().padStart(3, "0")}`)}"`;
}

/** The lines of a table keyed by instance map, ascending, `linesOf(maps[map])` giving a map's
 * entries; `depth` is how many tabs in it sits. */
export function linesByMap(maps, depth, linesOf) {
  const tabs = "\t".repeat(depth);
  return Object.keys(maps).map(Number).sort((a, b) => a - b).flatMap((map) =>
    [`${tabs}[${map}] = {`, ...linesOf(maps[map]).map((line) => `${tabs}\t${line},`), `${tabs}},`]);
}
