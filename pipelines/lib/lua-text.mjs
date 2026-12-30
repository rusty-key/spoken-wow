/** Escapes control bytes too: a raw newline is a syntax error that stops a whole pack loading. */
export function quote(text) {
  return `"${String(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"')
    .replace(/[\x00-\x1f\x7f]/g, (char) => `\\${char.charCodeAt(0).toString().padStart(3, "0")}`)}"`;
}

/** A page or book id as Lua writes it: a number bare, a minted id quoted. */
export function luaId(id) {
  return typeof id === "number" ? String(id) : quote(id);
}

/** A database id matching a Lua key: numeric strings stay numbers, minted ids stay strings. */
export function luaTableId(id) {
  const value = String(id);
  return /^\d+$/.test(value) ? Number(value) : value;
}

export function compareIds(a, b) {
  return typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
}

/** The lines of a table keyed by instance map, ascending, `linesOf(maps[map])` giving a map's
 * entries; `depth` is how many tabs in it sits. */
export function linesByMap(maps, depth, linesOf) {
  const tabs = "\t".repeat(depth);
  return Object.keys(maps).map(Number).sort((a, b) => a - b).flatMap((map) =>
    [`${tabs}[${map}] = {`, ...linesOf(maps[map]).map((line) => `${tabs}\t${line},`), `${tabs}},`]);
}
