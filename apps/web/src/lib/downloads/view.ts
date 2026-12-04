import type { PathTotals } from "./store";

export type Counts = Pick<PathTotals, "day" | "week" | "month" | "total">;
export type ZipRow = Counts & { path: string; label: string };
export type RevRow = Counts & { rev: string };
export type PackRow = Counts & { id: string; revs: RevRow[] };

const MANIFEST = /^\/packs\/([^/]+)\/([^/]+)\.json$/;
const COUNTS = ["day", "week", "month", "total"] as const;

function add(into: Counts, from: Counts): void {
  for (const k of COUNTS) into[k] += from[k];
}

/** Spoken's zips, newest version first, and the packs with their revisions, newest first. */
export function downloadsView(rows: readonly PathTotals[]): { zips: ZipRow[]; packs: PackRow[] } {
  const zips: ZipRow[] = [];
  const packs = new Map<string, PackRow>();
  for (const row of rows) {
    const counts = { day: row.day, week: row.week, month: row.month, total: row.total };
    const manifest = MANIFEST.exec(row.path);
    if (manifest) {
      const [, id, rev] = manifest as unknown as [string, string, string];
      const pack = packs.get(id) ?? { id, revs: [], day: 0, week: 0, month: 0, total: 0 };
      pack.revs.push({ rev, ...counts });
      add(pack, counts);
      packs.set(id, pack);
    } else {
      zips.push({ path: row.path, label: row.label ?? row.path.slice(-64, -52), ...counts });
    }
  }
  for (const pack of packs.values()) pack.revs.sort((a, b) => b.rev.localeCompare(a.rev));
  zips.sort((a, b) => b.label.localeCompare(a.label, undefined, { numeric: true }));
  return { zips, packs: [...packs.values()].sort((a, b) => b.month - a.month || a.id.localeCompare(b.id)) };
}
