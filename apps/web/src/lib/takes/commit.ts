/**
 * Committing a take, for all three sections.
 *
 * This used to be written three times -- quests in generation/history.ts, zones through the
 * pipeline's store.mjs, books in books/store.ts -- and a rule changed in one did not reach
 * the others.
 *
 * AUDIO FILES ARE WRITTEN ONCE AND NEVER CHANGED. A take is one file in the archive and one
 * row; committing adds both and touches nothing already there. There is no "store" holding
 * whichever take is live: which take is live is the row's `isCurrent`, and the addon's
 * Sounds/ folder is assembled from the live rows when a pack is built
 * (scripts/audio/sounds.mjs). So a new take cannot overwrite an old one, and there is no
 * ordering between a store and the rows for a crash to fall in the middle of.
 *
 * THE ORDER: the bytes first, under a name that includes their hash, then the row. A crash
 * between the two leaves a file no row names -- unreferenced and harmless -- never a row
 * whose file is missing. The same holds for the bucket, where the name is the whole hash.
 *
 * The caller holds the file's lock, `${source}:${file}` (generation/lock.ts), across the
 * whole generation, so that two requests for one line cannot both spend credits. Every
 * section's regeneration and the restore route take the same key.
 */
import "server-only";

import path from "node:path";

import { recordActivity } from "@/lib/activity/store";
import { keep } from "@/lib/blobs/keep";
import { readsBlobs } from "@/lib/blobs/store";
import { queryIn, withTeam } from "@/lib/db";
import type { Source } from "@/lib/sections";
import { teamOf, type TeamId } from "@/lib/teams/store";

import { BASE_LANG, type Lang } from "@/lib/lang";

import { historyDirOf } from "./adapters";
import { archiveName, withLocalCopy } from "./bytes";
import { encodeForPack, encodingKeyFor, recordEncoding } from "./encode";
import { cutForPack } from "./pieces";
import type { TakeProvider } from "@/lib/generation/providers";

/** What a take was made with. Anything unknown is null, which means unknown, not unchanged. */
export type TakeFields = {
  lineId: string;
  voice?: string | null;
  narratorVoice?: string | null;
  voiceId?: string | null;
  modelId?: string | null;
  outputFormat?: string | null;
  settings?: unknown;
  characters?: number | null;
  credits?: number | null;
  /** Which generator made it, or `import`. ElevenLabs when omitted, which every caller before fish was. */
  provider?: TakeProvider;
  /** fish.audio's cost in dollars; never ElevenLabs credits. See migration 0043. */
  costUsd?: number | null;
  spokenHash?: string | null;
  dictionaryId?: string | null;
  dictionaryVersion?: string | null;
  /**
   * Whether the request carried a lead-in, and how many seconds were cut off the front.
   * True with a null length is a take that asked for one and did not get it, so it still
   * has the ramp-up in it. See lib/generation/leadin.ts. False when omitted: a take this
   * app did not cut never had one.
   */
  leadIn?: boolean;
  leadInSec?: number | null;
  createdBy?: string | null;
  /** One start per word the addon shows, in seconds (lib/generation/word-times.ts). */
  wordTimes?: number[] | null;
  /** Never a rewrite or a pronunciation spelling: a pack shows these to players. */
  shownText?: string | null;
};

export type Committed = {
  version: number;
  bytes: number;
  /** Null when the bucket is the only store. */
  archiveFile: string | null;
  /** Null when the bucket does not hold it. */
  sha256: string | null;
  durationSec: number | null;
};

/**
 * Write a new take and make it live.
 *
 * `measure` may be handed a temporary copy that is gone once this returns.
 */
export async function commitTake(
  source: Source,
  file: string,
  data: Buffer,
  fields: TakeFields,
  options: {
    lang?: Lang;
    measure?: (clip: string) => Promise<number | null>;
    /** The queue batch this take was cut for, which the activity log folds it under. */
    batchId?: string;
    /** `imported` for a clip from a team's own pack, logged under its `importId`. */
    origin?: "generated" | "imported";
    importId?: string;
    /** An imported pack's clips are kept as the Ogg they came as. */
    format?: "mp3" | "ogg";
    /** The bytes are already the team's pack encoding: ship them as they are. */
    asEncoding?: boolean;
  } = {},
): Promise<Committed> {
  const lang = options.lang ?? BASE_LANG;
  // Before any bytes are kept, so a language nobody owns leaves nothing behind.
  const team = await teamOf(lang);
  // Before the take goes live: a failure after it would report a live take as not made.
  const origin = options.origin ?? "generated";
  const profile = await encodingKeyFor(team, lang, { voice: fields.voice, narratorVoice: fields.narratorVoice, origin });

  const [{ next }] = await queryIn<{ next: number }>(
    team,
    `select coalesce(max("version"), 0) + 1 as "next" from "take"
      where "source" = $1 and "file" = $2 and "lang" = $3`,
    [source, file, lang],
  );

  const format = options.format ?? "mp3";
  const name = archiveName(next, data, format);
  const archived = path.join(historyDirOf(source, file, lang), name);
  const sha256 = await keep("takes", data, format === "ogg" ? "audio/ogg" : "audio/mpeg", archived, lang);
  const onDisk = !readsBlobs();
  const archiveFile = onDisk ? name : null;

  const commit = async (clip: string): Promise<Committed> => {
    const durationSec = options.measure ? await options.measure(clip) : null;
    await insertLive({
      team,
      source,
      file,
      lang,
      version: next,
      fields,
      bytes: data.byteLength,
      durationSec,
      archiveFile,
      sha256,
      batchId: options.batchId,
      origin,
      importId: options.importId,
    });
    // After the row, so the take is live even when its pack encoding fails. Only for a
    // master in the bucket, which is where a build finds its encoding.
    if (sha256) {
      const own = options.asEncoding
        ? await recordEncoding(source, sha256, profile, data, lang).catch((error: unknown) => {
            console.warn(`keeping imported ${source} take ${file} as its own encoding failed, encoding it instead:`, error);
            return null;
          })
        : null;
      if (!own) await encodeForPack(source, sha256, clip, profile, { lang, file, version: next, lineId: fields.lineId });
      await cutForPack(source, sha256, clip, profile, {
        lang,
        file,
        version: next,
        shownText: fields.shownText,
        wordTimes: fields.wordTimes,
      });
    }
    return { version: next, bytes: data.byteLength, archiveFile, sha256, durationSec };
  };
  return onDisk ? commit(archived) : withLocalCopy(data, format, commit);
}

/** Insert one take and make it the only live one, in one transaction as the language's team. */
async function insertLive(input: {
  team: TeamId;
  source: Source;
  file: string;
  lang: string;
  version: number;
  fields: TakeFields;
  bytes: number;
  durationSec: number | null;
  archiveFile: string | null;
  sha256: string | null;
  batchId?: string;
  origin: "generated" | "imported";
  importId?: string;
}): Promise<void> {
  const { source, file, lang, version, fields } = input;
  // || rather than ??: the worker passes "" for a batch whose owner's account is gone, and
  // both the take and its activity row are then nobody's.
  const createdBy = fields.createdBy || null;
  await withTeam(input.team, async (client) => {
    await client.query(
      `update "take" set "isCurrent" = false
        where "source" = $1 and "file" = $2 and "lang" = $3 and "isCurrent"`,
      [source, file, lang],
    );
    // A page folded into another keeps its old file, so a readables page can have live takes under
    // two files; the new one replaces them all.
    if (source === "readables") {
      await client.query(
        `update "take" set "isCurrent" = false
          where "source" = 'readables' and "lineId" = $1 and "lang" = $2 and "isCurrent"`,
        [fields.lineId, lang],
      );
    }
    await client.query(
      `insert into "take"
         ("source", "lang", "file", "lineId", "version", "isCurrent", "origin",
          "voice", "narratorVoice", "voiceId", "modelId", "outputFormat", "settings",
          "characters", "credits", "durationSec", "bytes", "spokenHash", "dictionaryId",
          "dictionaryVersion", "leadIn", "leadInSec", "createdBy", "archiveFile",
          "provider", "costUsd", "wordTimes", "sha256", "shownText")
       values ($1, $2, $3, $4, $5, true, $28, $6, $7, $8, $9, $10, $11::jsonb,
               $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)`,
      [
        source,
        lang,
        file,
        fields.lineId,
        version,
        fields.voice ?? null,
        fields.narratorVoice ?? null,
        fields.voiceId ?? null,
        fields.modelId ?? null,
        fields.outputFormat ?? null,
        fields.settings === undefined || fields.settings === null
          ? null
          : JSON.stringify(fields.settings),
        fields.characters ?? null,
        fields.credits ?? null,
        input.durationSec,
        input.bytes,
        fields.spokenHash ?? null,
        fields.dictionaryId ?? null,
        fields.dictionaryVersion ?? null,
        fields.leadIn ?? false,
        fields.leadInSec ?? null,
        createdBy,
        input.archiveFile,
        fields.provider ?? "elevenlabs",
        fields.costUsd ?? null,
        fields.wordTimes ?? null,
        input.sha256,
        fields.shownText ?? null,
        input.origin,
      ],
    );
    const at = { lang: lang as Lang, source, subject: file, lineId: fields.lineId, actorId: createdBy };
    await recordActivity(
      input.origin === "imported"
        ? { ...at, kind: "take.imported", detail: { version, ...(input.importId ? { importId: input.importId } : {}) } }
        : {
            ...at,
            kind: "take.generated",
            detail: {
              version,
              provider: fields.provider ?? "elevenlabs",
              credits: fields.credits ?? null,
              costUsd: fields.costUsd ?? null,
              ...(input.batchId ? { batchId: input.batchId } : {}),
            },
          },
      client,
    );
  });
}
