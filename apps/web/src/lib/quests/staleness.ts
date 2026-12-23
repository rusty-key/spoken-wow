/**
 * Which files hold audio of text that has since changed, or of a voice a language admin has
 * since replaced.
 *
 * Migration 0006 already records the answer without knowing it: `spokenHash` is a sha-256 of
 * the exact string sent to the provider, before the lexicon, written on every take since. Hash what would be sent
 * today and compare. Nothing read it until now.
 *
 * It catches more than an override. The hash moves when the regex rules in
 * voice/pronunciation.json change and when the corpus text does, so "this take predates the
 * current text" is answered for all three at once - which is the honest question anyway.
 *
 * A null hash is UNKNOWN, not unchanged, and is reported as fresh. Audio the CLI narrated
 * before the app kept records, and every take from before 0006, has no hash, so calling
 * those stale would mark most of the store on a claim nothing can support.
 */
import { BASE_LANG, type Lang } from "../lang";
import { fileIndex } from "../audio";
import type { CorpusLine } from "../corpus";
import { readAs } from "../teams/store";
import { shapedText, takeHash } from "../generation/files";
import { layoutOf } from "../generation/layout";
import { npcDirections } from "../generation/npc-direction";
import { currentConfig } from "../generation/settings";
import { overrideOf } from "./override";
import type { LineOverride } from "./override";
import { readOverrides } from "./overrides";
import type { TakeProvider } from "../generation/providers";
import { directionsIn } from "../npc/store";
import { voiceChanges, voicedBeforeChange, type VoiceChange } from "../voices/changes";

type Row = {
  file: string;
  spokenHash: string | null;
  provider: TakeProvider;
  modelId: string | null;
  voice: string | null;
  narratorVoice: string | null;
  voiceId: string | null;
  createdAt: Date;
};

const COLUMNS = `"file", "spokenHash", "provider", "modelId", "voice", "narratorVoice", "voiceId", "createdAt"`;

/**
 * Of these files, the ones whose live take was made from different text.
 *
 * Takes the files rather than reading them all, because the caller usually has a page of
 * results and the answer for the other 17,000 lines is not wanted. Omitting them asks the
 * question of every take instead, which is what the "audio outdated" filter needs: a page's
 * worth of answers cannot narrow a search. That costs one query and a sha-256 per take, so it
 * is fetched only for the searches that read it, like the generation dates.
 */
export async function staleFiles(
  files?: string[],
  lang: Lang = BASE_LANG,
  // A caller that read them this request saves the stamp checks.
  known?: Map<string, LineOverride>,
  index?: Map<string, CorpusLine>,
): Promise<Set<string>> {
  if (files?.length === 0) return new Set();

  const rows = files
    ? await readAs<Row>(
        lang,
        `select ${COLUMNS} from "take"
          where "source" = 'quests' and "lang" = $2 and "isCurrent" and "file" = any($1::text[])`,
        [files, lang],
      )
    : await readAs<Row>(
        lang,
        `select ${COLUMNS} from "take"
          where "source" = 'quests' and "lang" = $1 and "isCurrent"`,
        [lang],
      );
  // What would be sent now: the language's overrides, and English's file rules, which another
  // language goes without, speaking with its own lexicon. Settings are read once for the whole
  // sweep, unlike regenerate.ts which reads them per line: a change landing mid-sweep would
  // only make half the answer describe a configuration that was never used to generate.
  const overrides = known ?? (await readOverrides(lang));
  return staleWith(rows, lang, overrides, index ?? (await fileIndex(lang)), await staleInputs(lang));
}

/** What decides staleness beside the takes, the overrides and the lines. */
export type StaleInputs = {
  raceTags: Record<string, string>;
  directions: Map<string, string>;
  changes: Map<string, VoiceChange>;
};

export async function staleInputs(lang: Lang): Promise<StaleInputs> {
  const [{ raceTags }, directions, changes] = await Promise.all([currentConfig(lang), directionsIn(lang), voiceChanges(lang)]);
  return { raceTags, directions, changes };
}

/**
 * staleFiles over take rows the caller already holds. live-takes.ts keeps the answer until an
 * argument changes, so anything else read in here would leave it serving old marks.
 */
export async function staleWith(
  rows: readonly Row[],
  lang: Lang,
  overrides: Map<string, LineOverride>,
  lines: Map<string, CorpusLine>,
  { raceTags, directions, changes }: StaleInputs,
): Promise<Set<string>> {
  const npcDirectionOf = await npcDirections(lang, directions);

  const stale = new Set<string>();
  for (const row of rows) {
    // Voice changes are made in ElevenLabs slots; a fish.audio take keeps its own reference.
    if (row.provider === "elevenlabs" && voicedBeforeChange(row, changes)) {
      stale.add(row.file);
      continue;
    }
    // An imported take has no hash: nothing recorded what text it was voiced from.
    if (!row.spokenHash || row.provider === "import") continue;
    const line = lines.get(row.file);
    if (!line) continue;
    const text = overrideOf(overrides, row.file)?.text ?? line.text;
    // The string regenerate.ts sends, so a take of "[hic]" is compared against "[hic]" and not
    // "<hic>", and a dwarf take against its accent direction and its NPC's - otherwise every
    // dwarf line reads as stale forever rather than once. By the provider that made the take:
    // what it would be sent now is its question. Its model too, where that changes the layout.
    const npc = npcDirectionOf(line);
    const layout = layoutOf(row.provider, row.modelId);
    const shaped = shapedText(text, lang, line, layout, raceTags, npc);
    if (takeHash(shaped, layout, line.voice, raceTags, npc) !== row.spokenHash) {
      stale.add(row.file);
    }
  }
  return stale;
}
