import "server-only";

import {
  bookCandidates,
  loadBookCorpus,
  matchBook,
  matchedOwners,
  pageDescriber,
  type BookMatchResult,
} from "@/lib/contributions/book-match";
import { momentHasSpeaker } from "@/lib/contributions/accept";
import { clientsOf, type ClientFamily } from "@/lib/contributions/client";
import { readable } from "@/lib/contributions/compare";
import type { ContributionStatus } from "@/lib/contributions/contributions";
import { englishFor } from "@/lib/contributions/english";
import type { ReaderGender } from "@/lib/contributions/gender";
import { lineStates, type LineState } from "@/lib/contributions/known";
import { npcSummaries } from "@/lib/contributions/npc-summaries";
import { waitingReason, type Section, type WaitingReason } from "@/lib/contributions/query";
import { readerGenderOf } from "@/lib/contributions/readers";
import { contributionsIn, type Contribution } from "@/lib/contributions/store";
import { bookFor, questFor, type BookSummary, type NpcSummary, type QuestSummary } from "@/lib/contributions/triage";
import { query } from "@/lib/db";
import type { Game } from "@/lib/game";
import { BASE_LANG, langName, type Lang } from "@/lib/lang";
import { tableOf } from "@/lib/tables";
import { gameOf } from "@/lib/teams/store";
import { loadRoster } from "@/lib/voices/roster-store";

/** What accepting the text would do: write a line the corpus lacks, change one it has, or nothing. */
export type ContributionKind = "new" | "correction" | "known";

export const KINDS: Record<LineState["kind"], ContributionKind> = {
  missing: "new",
  changed: "correction",
  known: "known",
};

/** Built field by field: the stored row also holds the sender's name, email and account. */
export type ContributionItem = {
  id: number;
  section: Section;
  kind: ContributionKind;
  status: ContributionStatus;
  /** The triage key, which is no line's id. */
  key: string;
  text: string | null;
  englishText: string | null;
  /**
   * For a correction, what accepting it as a fix replaces (`text`), and the game's own text it was
   * compared on (`printed`), which an edit leaves as it was. `closest` indexes the one nearest the
   * player's text.
   */
  wordings: { lineId: string; variant: number; text: string; printed: string }[];
  closest: number | null;
  quest: QuestSummary | null;
  npc: Pick<NpcSummary, "npcKind" | "npcId" | "npcName" | "race" | "gender" | "flavor"> | null;
  book: Pick<BookSummary, "title" | "number" | "match" | "label" | "sentOwners" | "matchedOwners" | "candidates"> | null;
  place: { zone: string | null; subzone: string | null } | null;
  readerGender: ReaderGender | null;
  /** Why accepting would be refused until an admin acts, or null. */
  waiting: WaitingReason | null;
  /** What the player wrote beside the text. */
  comment: string | null;
  rejectReason: string | null;
  count: number;
  clients: { family: ClientFamily; build: string | null }[];
  createdAt: string;
  updatedAt: string;
};

const wordingKey = (line: { lineId: string; variant: number }) => `${line.lineId}|${line.variant}`;

/** What each quest wording the rows would correct speaks now, by wordingKey. */
async function spokenTexts(game: Game, lang: Lang, states: readonly LineState[]): Promise<Map<string, string>> {
  const lineIds = states.flatMap((state) => (state.kind === "changed" ? state.wordings.map((line) => line.lineId) : []));
  if (lineIds.length === 0) return new Map();
  const rows = await query<{ lineId: string; variant: number; text: string }>(
    `select "lineId", "variant", "text" from ${tableOf(game, "quest_line")}
      where "lang" = $1 and "isCurrent" and "lineId" = any($2::text[])`,
    [lang, lineIds],
  );
  return new Map(rows.map((row) => [wordingKey(row), row.text]));
}

export async function contributionItems(lang: Lang, rows: Contribution[]): Promise<ContributionItem[]> {
  if (rows.length === 0) return [];
  const game = await gameOf(lang);
  const [states, roster, hasSpeaker, english, corpus] = await Promise.all([
    lineStates(game, rows),
    loadRoster(lang),
    momentHasSpeaker(game, rows),
    englishFor(game, rows),
    rows.some((row) => row.source === "readables") ? loadBookCorpus(game) : null,
  ]);
  const [npcs, spoken] = await Promise.all([npcSummaries(game, rows, roster), spokenTexts(game, lang, states)]);
  const describe = corpus && pageDescriber(corpus)(lang);

  return rows.map((row, index) => {
    const state = states[index];
    const quest = questFor(row);
    const npc = npcs[row.id] ?? null;
    let book: ContributionItem["book"] = null;
    let englishText = english.get(row.id) ?? null;
    if (corpus && describe && row.source === "readables") {
      const match: BookMatchResult = matchBook(row, corpus);
      const summary = bookFor(row, match, describe, undefined, bookCandidates(match, corpus, row), matchedOwners(match, corpus, row));
      if (summary) {
        const { href: _href, ...shown } = summary;
        book = shown;
      }
      if (lang !== BASE_LANG && "lineId" in match) englishText = corpus.byLine.get(match.lineId)?.texts.get(BASE_LANG) ?? null;
    }
    return {
      id: Number(row.id),
      section: row.source,
      kind: KINDS[state.kind],
      status: row.status,
      key: row.key,
      text: row.text,
      englishText,
      wordings:
        state.kind === "changed"
          ? state.wordings.map((line) => ({
              lineId: line.lineId,
              variant: line.variant,
              text: readable(spoken.get(wordingKey(line)) ?? line.text),
              printed: readable(line.text),
            }))
          : [],
      closest: state.kind === "changed" ? state.closest : null,
      quest,
      npc: npc && {
        npcKind: npc.npcKind,
        npcId: npc.npcId,
        npcName: npc.npcName,
        race: npc.race,
        gender: npc.gender,
        flavor: npc.flavor,
      },
      book,
      place: row.source === "places" ? { zone: row.meta.zone ?? null, subzone: row.meta.subzone ?? null } : null,
      readerGender: readerGenderOf(row.meta),
      waiting:
        row.status === "new" && state.kind === "missing"
          ? waitingReason({ source: row.source, quest, hasSpeaker: hasSpeaker.has(row.id) }, npc, roster, langName(lang))
          : null,
      comment: row.body,
      rejectReason: row.rejectReason,
      count: row.count,
      clients: clientsOf(row).map(({ family, buildNumber }) => ({ family, build: buildNumber })),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export const unknownContribution = (id: string) =>
  Response.json({ error: `unknown contribution ${id}` }, { status: 404 });

/** The row, where it was sent in `lang` to the game the token's owner works in. */
export async function contributionIn(lang: Lang, id: number): Promise<Contribution | null> {
  const [row] = await contributionsIn(await gameOf(lang), lang, [id]);
  return row ?? null;
}
