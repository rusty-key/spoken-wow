/**
 * The lines /back/infill lists, and the clips made there. English only: another language's words
 * around a token often change with it.
 */
import "server-only";

import { audioRelPath, fileIndex } from "@/lib/audio";
import type { CorpusLine } from "@/lib/corpus";
import { INFILL_MODEL } from "@/lib/generation/fish-infill";
import { BASE_LANG } from "@/lib/lang";
import { speakQuestTokens } from "@/lib/player-words";
import { corpus } from "@/lib/quests/catalogue";
import { overrideOf } from "@/lib/quests/override";
import { queryAs, readAs } from "@/lib/teams/store";
import { fishCost } from "@/lib/voices/fish";

import type { InfillClip, InfillFilter, InfillLine, InfillPage } from "./types";
import { filesWith, variantsOf } from "./variants";
import { kindsIn, placeholdersOf, wordsOf, type Reader, type Span } from "./words";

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
  return speakQuestTokens(take?.override ?? line.text, BASE_LANG, line.playerGender, line.game);
}

/** Times are one per shown word; any other count places the wrong word. */
const timesOf = (shown: string, take: LiveRow) =>
  take.wordTimes?.length === wordsOf(shown).length ? take.wordTimes : null;

const CLIP_COLUMNS = `"id"::text as "id", "file", "race", "class", "takeVersion", "transcript", "patchedSha256", "rawSha256"`;
type ClipRow = InfillClip & { file: string };

const toClip = ({ file: _file, ...clip }: ClipRow): InfillClip => clip;

/** The files a filter is about, or null for no filter. "untried" is every file not among them. */
async function filesIn(state: InfillFilter["state"]): Promise<Set<string> | null> {
  if (state === "any") return null;
  if (state !== "tried" && state !== "untried") return filesWith(state);
  const [clips, variants] = await Promise.all([
    readAs<{ file: string }>(BASE_LANG, `select distinct "file" from "infill_clip" where "lang" = $1`, [BASE_LANG]),
    filesWith(null),
  ]);
  return variants.union(new Set(clips.map((row) => row.file)));
}

/** The files a search finds: by any line that shares one, since a report names the line its player heard. */
async function filesSaying(q: string): Promise<Set<string> | null> {
  const wanted = q.trim().toLowerCase();
  if (!wanted) return null;
  const { lines } = await corpus(BASE_LANG);
  return new Set(
    lines
      .filter((line) => [line.text, line.npcName, line.voice, line.questTitle, line.lineId].some((field) => field?.toLowerCase().includes(wanted)))
      .map(audioRelPath),
  );
}

export async function infillPage({ kind, state, q, page }: InfillFilter): Promise<InfillPage> {
  const [index, tried, searched] = await Promise.all([
    fileIndex(BASE_LANG),
    filesIn(state),
    filesSaying(q),
  ]);
  const found = [...index.values()].filter((line) => {
    const kinds = line.generatable ? kindsIn(line.originalText) : [];
    if (kind === "any" ? kinds.length === 0 : !kinds.includes(kind)) return false;
    if (tried && tried.has(audioRelPath(line)) !== (state !== "untried")) return false;
    return !searched || searched.has(audioRelPath(line));
  });
  const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const at = Math.min(Math.max(1, page), pages);
  const lines = found.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE);
  const files = lines.map(audioRelPath);
  const [live, clips, variants] = await Promise.all([
    liveTakes(files),
    readAs<ClipRow>(
      BASE_LANG,
      `select ${CLIP_COLUMNS} from "infill_clip" where "lang" = $1 and "file" = any($2) order by "infill_clip"."id" desc`,
      [BASE_LANG, files],
    ),
    variantsOf(files),
  ]);
  const takes = new Map(live.map((row) => [row.file, row]));
  return {
    lines: lines.map((line): InfillLine => {
      const file = audioRelPath(line);
      const take = takes.get(file);
      const text = saidBy(line, take);
      const placeholders = placeholdersOf(line.originalText, text, line.playerGender, line.game);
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
        variants: variants.get(file) ?? [],
      };
    }),
    total: found.length,
    page: at,
    pages,
  };
}

export async function infillTake(file: string): Promise<InfillTake | null> {
  const line = (await fileIndex(BASE_LANG)).get(file);
  if (!line || kindsIn(line.originalText).length === 0) return null;
  const [take] = await liveTakes([file]);
  if (!take) return null;
  const shown = saidBy(line, take);
  return { line, shown, version: take.version, wordTimes: timesOf(shown, take) };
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
