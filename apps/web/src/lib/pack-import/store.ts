/** Importing a quests pack a team built before joining: each clip becomes its file's live take. */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { recordActivity } from "@/lib/activity/store";
import { fileIndex } from "@/lib/audio";
import { sha256Of } from "@/lib/blobs/store";
import { queryIn } from "@/lib/db";
import type { Lang } from "@/lib/lang";
import { probeRecording } from "@/lib/recordings/probe";
import { commitTake } from "@/lib/takes/commit";
import { PROFILE, profileOf } from "@/lib/takes/encode";
import { teamOf, type TeamId } from "@/lib/teams/store";

export type Verdict = "import" | "skip" | "unmatched";
export type CheckItem = { file: string; sha256: string; modifiedAt: number };

/** What PLAIN encodes to: a clip in any other shape can not be its own encoding. */
const PLAIN_RATE = 44100;
const PLAIN_CHANNELS = 1;

/**
 * Per item: `unmatched` for a file no line has, `skip` when the live take is the same bytes or
 * newer than the clip, else `import`.
 */
export async function verdicts(lang: Lang, items: CheckItem[]): Promise<Verdict[]> {
  return judge(lang, await fileIndex(lang), await teamOf(lang), items);
}

async function judge(lang: Lang, index: Map<string, unknown>, team: TeamId, items: CheckItem[]): Promise<Verdict[]> {
  // A pack the site built holds the takes' encodings, not their masters: either is the same audio.
  const rows = await queryIn<{ file: string; hashes: (string | null)[]; createdAt: Date }>(
    team,
    `select t."file", t."createdAt",
            array_append(array(select e."encodedSha256" from "take_encoding" e
                                where e."source" = 'quests' and e."sha256" = t."sha256"), t."sha256") as "hashes"
       from "take" t
      where t."source" = 'quests' and t."lang" = $1 and t."isCurrent" and t."file" = any($2)`,
    [lang, items.map((item) => item.file)],
  );
  const live = new Map(rows.map((row) => [row.file, row]));
  return items.map((item) => {
    if (!index.has(item.file)) return "unmatched";
    const take = live.get(item.file);
    if (take && (take.hashes.includes(item.sha256) || take.createdAt.getTime() >= item.modifiedAt)) return "skip";
    return "import";
  });
}

/** Logs one run of an import, which its takes fold under, and returns its id. */
export async function startImport(lang: Lang, pack: string, clips: number, actorId: string | null): Promise<string> {
  const importId = randomUUID();
  await recordActivity({ kind: "import.quests", lang, actorId, detail: { importId, pack, clips } });
  return importId;
}

export type Imported = { verdict: Verdict; version?: number; error?: string };

export async function importClip(
  lang: Lang,
  clip: { file: string; data: Buffer; modifiedAt: number; importId: string; actorId: string | null },
): Promise<Imported> {
  const index = await fileIndex(lang);
  const team = await teamOf(lang);
  // Again here: the browser's check may be older than a take made on the site since.
  const [verdict] = await judge(lang, index, team, [{ file: clip.file, sha256: sha256Of(clip.data), modifiedAt: clip.modifiedAt }]);
  const line = index.get(clip.file);
  if (verdict !== "import" || !line) return { verdict };

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spoken-import-"));
  try {
    const local = path.join(dir, "clip.ogg");
    await fs.writeFile(local, clip.data);
    const probed = await probeRecording(local);
    if ("error" in probed) return { verdict, error: `The clip ${probed.error}.` };
    if (probed.format !== "ogg") return { verdict, error: "The clip is mp3; a pack's clips are Ogg Vorbis." };

    const plain = (await profileOf(team)) === PROFILE;
    const committed = await commitTake(
      "quests",
      clip.file,
      clip.data,
      { lineId: line.lineId, provider: "import", outputFormat: "ogg", createdBy: clip.actorId },
      {
        lang,
        origin: "imported",
        format: "ogg",
        importId: clip.importId,
        asEncoding: plain && probed.sampleRate === PLAIN_RATE && probed.channels === PLAIN_CHANNELS,
        measure: async () => probed.durationSec,
      },
    );
    return { verdict, version: committed.version };
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
