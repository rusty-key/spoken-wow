/**
 * The corrections among a section's rows: contributions for a quest moment or book page the corpus
 * already has, whose text says something else. Each carries the corpus wordings it could replace
 * and the player's text, for CorrectionTable.
 *
 * Built from the rows and line states the contributions page has already read
 * (listedWithPending), so showing corrections beside the new lines costs no second listing.
 */
import "server-only";

import type { CorrectionRow, CorrectionSource } from "@/components/CorrectionTable";
import type { Game } from "@/lib/game";
import { explorerHref } from "@/lib/links";
import { observedFrom } from "@/lib/npc/resolve";

import { loadBookCorpus, matchBook, matchedOwners, pageDescriber, sameTitledBooks, type BookCorpus } from "./book-match";
import { classWordMarks, isMarked } from "./class-words";
import { clientsOf, sentFrom } from "./client";
import { readable } from "./compare";
import { tabOf, type LineState } from "./known";
import { momentOf } from "./naming";
import { matchesSearch, matchesStage, type ClientFilter, type StageFilter } from "./query";
import { readerGenderOf, readersOf } from "./readers";
import { observationMeta, type Contribution } from "./store";
import { bookFor, questFor, type BookSummary } from "./triage";
import type { Filter } from "@/lib/search";

export async function correctionRowsFor(
  game: Game,
  {
    listed,
    states,
    source,
    client,
    stage,
    minSent,
    q,
    searchIn,
    pageHref,
  }: {
    listed: Contribution[];
    states: LineState[];
    source: CorrectionSource;
    client: ClientFilter;
    stage: StageFilter;
    minSent: number | undefined;
    q: string;
    searchIn: Filter;
    pageHref: (lineId: string) => string;
  },
): Promise<CorrectionRow[]> {
  const candidates = listed.flatMap((row, index) => {
    const state = states[index];
    if (row.count < (minSent ?? 0)) return [];
    return state.kind === "changed" && tabOf(row.status, state) === "corrections" ? [{ row, state }] : [];
  });
  if (candidates.length === 0) return [];
  const [marks, readers, corpus] = await Promise.all([
    classWordMarks(game, candidates.map(({ row }) => row)),
    source === "quests"
      ? readersOf(game, candidates.flatMap(({ row, state }) => state.wordings.map((line) => ({ ...line, lang: row.locale }))))
      : () => [],
    source === "readables" ? loadBookCorpus(game) : null,
  ]);

  const bookOf = corpus ? bookReader(corpus, pageHref) : () => null;

  return candidates.flatMap(({ row, state }) => {
    const clients = clientsOf(row);
    if (!sentFrom(clients, client)) return [];
    const quest = source === "quests" ? questFor(row) : null;
    if (source === "quests" && !matchesStage(quest, stage)) return [];
    const observed = observedFrom(observationMeta(row));
    const npc = observed.npcId === null ? null : { npcId: observed.npcId, npcName: observed.npcName };
    const wordings = state.wordings.map((line) => {
      const before = readable(line.text);
      const current = readable(line.currentText ?? line.text);
      return {
        lineId: line.lineId,
        variant: line.variant,
        editHref: explorerHref(source, line.lineId),
        before,
        ...(current !== before
          ? { narration: current, rewritten: line.origin !== undefined && line.origin !== "extracted" }
          : {}),
        split: momentOf(line.lineId) !== line.lineId,
        readBy: readers(row.locale, line.lineId, line.variant),
      };
    });
    const corpusText = wordings.flatMap(({ before, narration }) => narration === undefined ? [before] : [before, narration]).join("\n");
    // Readables have no NPC or quest, so a number there is text to find, not an id.
    const searchedIn = source === "readables" ? "text" : searchIn;
    if (!matchesSearch({ text: `${row.text ?? ""}\n${corpusText}`, npc: npc ?? undefined, quest }, q, searchedIn)) return [];
    return [
      {
        id: row.id,
        wordings,
        closest: state.closest,
        quest: quest === "gossip" || quest === null ? null : { ...quest, classWord: isMarked(marks, row) },
        title: source === "readables" ? bookTitleOf(row.meta) : null,
        book: bookOf(row),
        clients,
        locale: row.locale,
        count: row.count,
        createdAt: row.createdAt,
        status: row.status,
        npc,
        after: row.text ?? "",
        readerGender: readerGenderOf(row.meta),
        body: row.body,
        rejectReason: row.rejectReason,
      },
    ];
  });
}

function bookReader(corpus: BookCorpus, pageHref: (lineId: string) => string): (row: Contribution) => BookSummary | null {
  const describe = pageDescriber(corpus);
  return (row) => {
    const match = matchBook(row, corpus);
    const book = bookFor(row, match, describe(row.locale), pageHref, sameTitledBooks(match, corpus, row), matchedOwners(match, corpus, row));
    // `wordings` already carries the page's words to the client.
    return book && match.kind === "correction" ? { ...book, match: { ...match, current: "" } } : book;
  };
}

/** The title and page number a client showed a book page under. */
function bookTitleOf(meta: Record<string, string>): string | null {
  const title = meta.book?.trim();
  if (!title) return null;
  return meta.number ? `${title} p.${meta.number}` : title;
}
