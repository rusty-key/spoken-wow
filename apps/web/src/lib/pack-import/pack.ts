/**
 * Reading a Spoken quests pack in the browser, from a picked folder or a zip, into the clips it
 * would import. Browser-safe: no server imports.
 */
import { inflateSync } from "fflate";

export type PackEntry = {
  /** Relative to what was picked, `/`-separated. */
  path: string;
  size: number;
  modifiedAt: number;
  read: () => Promise<Uint8Array>;
};

/** One clip and the take file it would replace (`quests/1718-accept.mp3`). */
export type Clip = { file: string; entry: PackEntry };

export type Skip = { path: string; reason: "not in the length table" | "no clip for this stem" };

export type Pack = {
  folder: string;
  version: string | null;
  lang: string;
  clips: Clip[];
  skipped: Skip[];
  error?: string;
};

const SUBFOLDERS = ["quests", "gossip", "followup"] as const;

// As scripts/lib/packs.mjs names a pack's folder; no language means English.
const QUESTS_FOLDER = /^SpokenQuestsAudio(Alliance|Horde|Shared|Gossip|All)(?:_([a-z]{2}[A-Z]{2})(?:_[a-z][a-z0-9-]{1,40})?)?$/;

export function describePack(folder: string): { pack: string; lang: string } | null {
  const m = QUESTS_FOLDER.exec(folder);
  return m ? { pack: m[1].toLowerCase(), lang: m[2] ?? "enUS" } : null;
}

/** The stems `sound_length_table.lua` lists, with their lengths. A clip not listed never plays. */
export function parseLengthTable(lua: string): Map<string, number> {
  const stems = new Map<string, number>();
  for (const m of lua.matchAll(/\["([^"]+)"\]\s*=\s*([\d.]+)/g)) stems.set(m[1], Number(m[2]));
  return stems;
}

const text = async (entry: PackEntry | undefined) => (entry ? new TextDecoder().decode(await entry.read()) : null);

/** Every quests pack among `entries`: each folder holding a `.toc` named after itself. */
export async function readPacks(entries: PackEntry[], pageLang: string): Promise<Pack[]> {
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const roots = entries
    .map((e) => /^(?:(.*)\/)?([^/]+)\/\2\.toc$/.exec(e.path))
    .filter((m): m is RegExpExecArray => m !== null)
    .map((m) => ({ root: m[1] ? `${m[1]}/${m[2]}` : m[2], folder: m[2] }))
    .sort((a, b) => a.folder.localeCompare(b.folder));
  return Promise.all(roots.map(({ root, folder }) => readPack(root, folder, entries, byPath, pageLang)));
}

async function readPack(
  root: string,
  folder: string,
  entries: PackEntry[],
  byPath: Map<string, PackEntry>,
  pageLang: string,
): Promise<Pack> {
  const toc = (await text(byPath.get(`${root}/${folder}.toc`))) ?? "";
  const version = /^## Version:\s*(.+?)\s*$/m.exec(toc)?.[1] ?? null;
  const described = describePack(folder);
  const refused = (error: string): Pack => ({ folder, version, lang: described?.lang ?? pageLang, clips: [], skipped: [], error });
  if (!described) return refused(`${folder} is not a Spoken quests pack.`);
  if (!/^## X-SpokenQuests-DataModule-Version:/m.test(toc)) {
    return refused(`${folder}.toc has no X-SpokenQuests-DataModule-Version, so Spoken would not load it as a quests pack.`);
  }
  if (described.lang !== pageLang) return refused(`This pack is ${described.lang}; open the import for ${described.lang} instead.`);
  const table = await text(byPath.get(`${root}/generated/sound_length_table.lua`));
  if (table === null) return refused(`${folder} has no generated/sound_length_table.lua.`);

  const stems = parseLengthTable(table);
  const found = new Map<string, Clip>();
  const skipped: Skip[] = [];
  for (const entry of entries) {
    const m = /^generated\/sounds\/([^/]+)\/([^/]+)\.ogg$/.exec(entry.path.slice(root.length + 1));
    if (!entry.path.startsWith(`${root}/`) || !m || !(SUBFOLDERS as readonly string[]).includes(m[1])) continue;
    if (!stems.has(m[2])) skipped.push({ path: entry.path, reason: "not in the length table" });
    else if (!found.has(m[2])) found.set(m[2], { file: `${m[1]}/${m[2]}.mp3`, entry });
  }
  skipped.sort((a, b) => a.path.localeCompare(b.path));
  for (const stem of [...stems.keys()].sort()) {
    if (!found.has(stem)) skipped.push({ path: stem, reason: "no clip for this stem" });
  }
  const clips = [...found.values()].sort((a, b) => a.file.localeCompare(b.file));
  return { folder, version, lang: described.lang, clips, skipped };
}

/**
 * A zip's files, each read from the file only when asked. The central directory is read here
 * rather than by fflate's unzip, which neither reports a file's modified time nor reads one file
 * without holding the whole archive in memory.
 */
export async function zipEntries(file: File): Promise<PackEntry[]> {
  const tailSize = Math.min(file.size, 65_557);
  const tail = new DataView(await file.slice(file.size - tailSize).arrayBuffer());
  let end = -1;
  for (let at = tailSize - 22; at >= 0; at--) {
    if (tail.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) throw new Error(`${file.name} is not a zip.`);
  const count = tail.getUint16(end + 10, true);
  const dirSize = tail.getUint32(end + 12, true);
  const dirAt = tail.getUint32(end + 16, true);
  if (count === 0xffff || dirAt === 0xffffffff) throw new Error(`${file.name} is a ZIP64 archive; zip each pack on its own.`);

  const dir = new DataView(await file.slice(dirAt, dirAt + dirSize).arrayBuffer());
  const names = new TextDecoder();
  const entries: PackEntry[] = [];
  for (let at = 0, i = 0; i < count; i++) {
    if (dir.getUint32(at, true) !== 0x02014b50) throw new Error(`${file.name}'s directory is damaged.`);
    const method = dir.getUint16(at + 10, true);
    const time = dir.getUint16(at + 12, true);
    const date = dir.getUint16(at + 14, true);
    const packed = dir.getUint32(at + 20, true);
    const size = dir.getUint32(at + 24, true);
    const nameLength = dir.getUint16(at + 28, true);
    const extraLength = dir.getUint16(at + 30, true);
    const commentLength = dir.getUint16(at + 32, true);
    const local = dir.getUint32(at + 42, true);
    const path = names.decode(new Uint8Array(dir.buffer, dir.byteOffset + at + 46, nameLength));
    at += 46 + nameLength + extraLength + commentLength;
    if (path.endsWith("/")) continue;
    // DOS time is local time, two-second steps.
    const modifiedAt = new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
    entries.push({
      path,
      size,
      modifiedAt,
      read: async () => {
        const head = new DataView(await file.slice(local, local + 30).arrayBuffer());
        const start = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const data = new Uint8Array(await file.slice(start, start + packed).arrayBuffer());
        if (method === 0) return data;
        if (method === 8) return inflateSync(data, { out: new Uint8Array(size) });
        throw new Error(`${path} is compressed in a way this import cannot read (method ${method}).`);
      },
    });
  }
  return entries;
}
