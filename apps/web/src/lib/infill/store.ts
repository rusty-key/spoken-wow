/**
 * The lines /back/infill lists, and the clips made there. English only: another language's words
 * around a token often change with it.
 */
import "server-only";

import fs from "node:fs/promises";

import { audioRelPath, fileIndex } from "@/lib/audio";
import { blobBytes } from "@/lib/blobs/where";
import type { CorpusLine } from "@/lib/corpus";
import { INFILL_MODEL } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { speakQuestTokens } from "@/lib/player-words";
import { overrideOf } from "@/lib/quests/override";
import { takePath } from "@/lib/takes/store";
import { queryAs, readAs } from "@/lib/teams/store";
import { fishCost } from "@/lib/voices/fish";

import type { InfillClip, InfillFilter, InfillLine, InfillPage } from "./types";
import { hasToken, kindsIn, placeholdersOf, type Reader, type Span } from "./words";

const PAGE_SIZE = 25;

type LiveRow = { file: string; version: number; shownText: string | null; spokenHash: string | null; wordTimes: number[] | null };
/** A live take, and the override it was voiced from. */
type LiveTake = LiveRow & { override: string | null };

export type InfillTake = { line: CorpusLine; shown: string; version: number; wordTimes: number[] | null };

async function liveTakes(files: string[]): Promise<LiveTake[]> {
  const takes = await readAs<LiveRow>(
    BASE_LANG,
    `select "file", "version", "shownText", "spokenHash", "wordTimes" from "take"
      where "source" = 'quests' and "lang" = $1 and "isCurrent" and "file" = any($2)`,
    [BASE_LANG, files],
  );
  const overrides = await readAs<{ file: string; text: string; spokenHashes: string[] }>(
    BASE_LANG,
    `select "file", "text", "spokenHashes" from "line_override" where "lang" = $1 and "spokenHashes" && $2::text[]`,
    [BASE_LANG, takes.flatMap((take) => take.spokenHash ?? [])],
  );
  const byFile = new Map(overrides.map((row) => [row.file, row]));
  return takes.map((take) => {
    const override = overrideOf(byFile, take.file);
    const spoken = override?.spokenHashes.some((hash) => hash === take.spokenHash);
    return { ...take, override: spoken ? override!.text : null };
  });
}

/** The override first: `shownText` is the line as the addon shows it, whatever the voice says. */
function saidBy(line: CorpusLine, take?: LiveTake): string {
  if (!take?.override && take?.shownText) return take.shownText;
  return speakQuestTokens(take?.override ?? line.text, BASE_LANG, line.playerGender);
}

/** Times are one per shown word; any other count places the wrong word. */
const timesOf = (shown: string, take: LiveRow) =>
  take.wordTimes?.length === shown.split(/\s+/).filter(Boolean).length ? take.wordTimes : null;

const CLIP_COLUMNS = `"id"::text as "id", "file", "race", "class", "takeVersion", "transcript", "patchedSha256", "rawSha256", "createdAt"`;
type ClipRow = Omit<InfillClip, "createdAt"> & { file: string; createdAt: Date };

const toClip = ({ file: _file, createdAt, ...clip }: ClipRow): InfillClip => ({ ...clip, createdAt: createdAt.toISOString() });

export async function infillPage({ kind, state, q, page }: InfillFilter): Promise<InfillPage> {
  const [index, tried] = await Promise.all([
    fileIndex(BASE_LANG),
    readAs<{ file: string }>(BASE_LANG, `select distinct "file" from "infill_clip" where "lang" = $1`, [BASE_LANG]),
  ]);
  const withClips = new Set(tried.map((row) => row.file));
  const wanted = q.trim().toLowerCase();
  const found = [...index.values()].filter((line) => {
    if (!line.generatable || !hasToken(line.originalText)) return false;
    if (kind !== "any" && !kindsIn(line.originalText).includes(kind)) return false;
    if (state !== "any" && withClips.has(audioRelPath(line)) !== (state === "tried")) return false;
    return !wanted || [line.text, line.npcName, line.voice, line.questTitle, line.lineId].some((field) => field?.toLowerCase().includes(wanted));
  });
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const at = Math.min(Math.max(1, page), pages);
  const lines = found.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE);
  const files = lines.map(audioRelPath);
  const [live, clips] = await Promise.all([
    liveTakes(files),
    readAs<ClipRow>(
      BASE_LANG,
      `select ${CLIP_COLUMNS} from "infill_clip" where "lang" = $1 and "file" = any($2) order by "infill_clip"."id" desc`,
      [BASE_LANG, files],
    ),
  ]);
  const takes = new Map(live.map((row) => [row.file, row]));
  return {
    lines: lines.map((line): InfillLine => {
      const file = audioRelPath(line);
      const take = takes.get(file);
      const text = saidBy(line, take);
      const placeholders = placeholdersOf(line.originalText, text, line.playerGender);
      return {
        file,
        lineId: line.lineId,
        npcName: line.npcName,
        voice: line.voice,
        questTitle: line.questTitle,
        text,
        kinds: kindsIn(line.originalText),
        placeholders,
        take: take ? { version: take.version, timed: timesOf(text, take) !== null } : null,
        costUsd: fishCost(INFILL_MODEL, Buffer.byteLength(text) * (placeholders?.length ?? 1)),
        clips: clips.filter((clip) => clip.file === file).map(toClip),
      };
    }),
    total: found.length,
    page: at,
    pages,
  };
}

export async function infillTake(file: string): Promise<InfillTake | null> {
  const line = (await fileIndex(BASE_LANG)).get(file);
  if (!line || !hasToken(line.originalText)) return null;
  const [take] = await liveTakes([file]);
  if (!take) return null;
  const shown = saidBy(line, take);
  return { line, shown, version: take.version, wordTimes: timesOf(shown, take) };
}

export async function takeAudio(file: string, version: number): Promise<Buffer | null> {
  const stored = await takePath("quests", file, version, BASE_LANG);
  if (stored.kind === "blob") return blobBytes(stored.key, stored.lang ?? BASE_LANG);
  if (stored.kind === "file") return fs.readFile(stored.path).catch(() => null);
  return null;
}

export async function addClip(
  clip: Reader & {
    file: string;
    takeVersion: number;
    transcript: string;
    spans: Span[];
    patchedSha256: string;
    rawSha256: string;
    durationSec: number;
    createdBy: string;
  },
): Promise<InfillClip> {
  const { rows: [row] } = await queryAs<ClipRow>(
    BASE_LANG,
    `insert into "infill_clip"
       ("lang", "file", "takeVersion", "race", "class", "transcript", "spans", "patchedSha256", "rawSha256", "durationSec", "createdBy")
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning ${CLIP_COLUMNS}`,
    [
      BASE_LANG, clip.file, clip.takeVersion, clip.race, clip.class, clip.transcript, JSON.stringify(clip.spans),
      clip.patchedSha256, clip.rawSha256, clip.durationSec, clip.createdBy,
    ],
  );
  return toClip(row);
}

export async function isInfillAudio(sha256: string): Promise<boolean> {
  const rows = await readAs(BASE_LANG, `select 1 from "infill_clip" where "patchedSha256" = $1 or "rawSha256" = $1 limit 1`, [sha256]);
  return rows.length > 0;
}
