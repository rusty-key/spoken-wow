/**
 * What a moderator's request does to contributions, for the site's session routes and /api/v1 alike.
 * Each caller checks the permission first, and that the row is one it may act on.
 */
import "server-only";

import { namesOneBook } from "@readables-tools/lib/owners.mjs";

import { GAMES, type Game } from "@/lib/game";
import { INT32_MAX } from "@/lib/npc/npc";

import { resolveContribution, resolveContributions, type ResolveOutcome } from "./accept";
import { bulkAcceptable, loadBookCorpus, matchBook, titleIn, type BookMatchResult, type BookOwner } from "./book-match";
import type { ContributionStatus, ResolveManyResult } from "./contributions";
import { acceptAsWording, acceptCorrection, editCorrectionText, type WordingPick } from "./correction";
import type { ReaderGender } from "./gender";
import {
  readablesContributions,
  rewriteWaitingTexts,
  setContributionMatch,
  type BookAnswer,
  type Contribution,
  type ContributionPlace,
} from "./store";

export const UNKNOWN = "unknown contribution";

export type Moderated = { contribution: Contribution; refused: null } | { contribution: null; refused: Response };

const refuse = (status: number, body: Record<string, unknown>): Moderated => ({
  contribution: null,
  refused: Response.json(body, { status }),
});

export async function resolveOne(
  game: Game,
  id: number,
  status: ContributionStatus,
  userId: string,
  options: { text?: string; reason?: string | null; bookMatch?: BookMatchResult; mayIgnore: boolean },
): Promise<Moderated> {
  const { text, reason, bookMatch, mayIgnore } = options;
  const outcome = await resolveContribution(game, id, status, userId, undefined, mayIgnore, bookMatch, { text, reason });
  if (outcome.ok) return { contribution: outcome.contribution, refused: null };
  if (outcome.reason === "not-found") return refuse(404, { error: UNKNOWN });
  // needs-speaker and one-way are both refusals a moderator can act on -- 409, not 400: the
  // request was well-formed, the contribution's current state is what refuses it.
  return refuse(outcome.reason === "malformed" ? 400 : 409, { error: outcome.message, kind: outcome.reason });
}

/** `text` is the moderator's edit of the player's text, saved on the row before it is accepted. */
export type CorrectionRequest = {
  wording: boolean;
  pick?: WordingPick;
  split?: ReaderGender;
  text?: string;
  drops?: string[];
};

export async function acceptCorrectionRequest(
  game: Game,
  id: number,
  userId: string,
  { wording, pick, split, text, drops }: CorrectionRequest,
): Promise<Moderated> {
  let previous: string | null = null;
  if (text !== undefined) {
    const edited = await editCorrectionText(game, id, text, userId);
    if (!edited.ok) return refuse(400, { error: edited.message, kind: edited.reason });
    previous = edited.previous;
  }

  const outcome = wording
    ? await acceptAsWording(game, id, userId)
    : await acceptCorrection(game, id, userId, pick, undefined, split, drops);
  if (outcome.ok) return { contribution: outcome.contribution, refused: null };
  // A refused accept leaves the row as it was, the edit with it.
  if (previous !== null) await rewriteWaitingTexts(game, [{ id, text: previous }]);
  if (outcome.reason === "not-found") return refuse(404, { error: UNKNOWN });
  return refuse(409, { error: outcome.message, kind: outcome.reason, dropped: outcome.dropped });
}

const SKIPPED: Record<string, string> = {
  ambiguous: "Several pages could be this one -- pick it first.",
  known: "The corpus already has these words for this page.",
  correction: "This changes words the page already has -- accept it from the changes to lines we already have.",
  "new-book": "A new book is accepted one row at a time, so the title is checked first.",
};

/**
 * One result per id of `ids`, all of which the caller may act on.
 *
 * Accepting readables rows in bulk takes only those the matcher places in a page that exists or
 * will (bulkAcceptable): an ambiguous, known, correction or new-book row is left as it is and
 * answered with why, one corpus read for the lot. Each accept is held to the match checked here,
 * so a row another accept turned into a correction meanwhile is refused, not written.
 */
export async function resolveMany(
  places: ReadonlyMap<number, ContributionPlace>,
  ids: readonly number[],
  status: ContributionStatus,
  userId: string,
  { reason, mayIgnore }: { reason: string | null; mayIgnore: (id: number) => boolean },
): Promise<Map<number, ResolveManyResult>> {
  const skipped = new Map<number, string>();
  const outcomes = new Map<number, ResolveOutcome | Error>();
  for (const game of GAMES) {
    let own = ids.filter((id) => places.get(id)?.game === game);
    if (own.length === 0) continue;
    const bookMatches = new Map<number, BookMatchResult>();
    const readables = status === "accepted" ? await readablesContributions(game, own) : [];
    if (readables.length > 0) {
      const corpus = await loadBookCorpus(game);
      for (const row of readables) {
        const match = matchBook(row, corpus);
        if (bulkAcceptable(match)) bookMatches.set(row.id, match);
        else skipped.set(row.id, SKIPPED[match.kind]);
      }
      own = own.filter((id) => !skipped.has(id));
    }
    const resolved = await resolveContributions(game, own, status, userId, mayIgnore, bookMatches, reason);
    for (const [id, outcome] of resolved) outcomes.set(id, outcome);
  }

  return new Map(ids.map((id) => [id, resultOf(id, skipped.get(id), outcomes.get(id))]));
}

function resultOf(id: number, skipped: string | undefined, outcome: ResolveOutcome | Error | undefined): ResolveManyResult {
  if (skipped !== undefined) return { ok: false, error: skipped };
  if (outcome instanceof Error) {
    console.error(`resolving contribution ${id}`, outcome);
    return { ok: false, error: "That didn't go through -- try again." };
  }
  if (!outcome || (!outcome.ok && outcome.reason === "not-found")) return { ok: false, error: UNKNOWN };
  return outcome.ok ? { ok: true } : { ok: false, error: outcome.message };
}

export const BAD_BOOK_ANSWER =
  "a page, a book and page number, a new book with the item or object that opens it, or clear";

/** Undefined for an id nothing can have, and for the letter copy, which every letter shares. */
function ownerOf(value: unknown): BookOwner | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, id } = value as Record<string, unknown>;
  if ((kind !== "item" && kind !== "object") || typeof id !== "number") return undefined;
  return Number.isInteger(id) && id > 0 && id <= INT32_MAX && namesOneBook(kind, id) ? { kind, id } : undefined;
}

/** A request's answer to "which page is this?": null to clear it, undefined when it is not one. */
export function bookAnswerOf(body: Record<string, unknown>): BookAnswer | undefined {
  if (body.clear === true) return null;
  if (body.newBook === true) {
    if (body.owner === undefined) return { newBook: true };
    const owner = ownerOf(body.owner);
    return owner && { newBook: true, owner };
  }
  if (typeof body.lineId === "string" && /^b:(\d+|n[0-9a-f-]{36})$/.test(body.lineId)) return { lineId: body.lineId };
  if (typeof body.bookId === "string" && typeof body.pageNumber === "number"
      && Number.isInteger(body.pageNumber) && body.pageNumber > 0 && body.pageNumber <= 1000) {
    return { bookId: body.bookId, pageNumber: body.pageNumber };
  }
  return undefined;
}

export async function recordBookAnswer(
  { game, locale }: ContributionPlace,
  id: number,
  answer: BookAnswer,
  userId: string,
): Promise<Response> {
  const corpus = await loadBookCorpus(game);
  if (answer && "lineId" in answer && !corpus.pages.some((p) => p.lineId === answer.lineId)) {
    return Response.json({ error: `${answer.lineId} is not a page` }, { status: 400 });
  }
  if (answer && "bookId" in answer && !corpus.pages.some((p) => p.bookId === answer.bookId)) {
    return Response.json({ error: `there is no book ${answer.bookId}` }, { status: 400 });
  }

  if (answer && "newBook" in answer && answer.owner) {
    const { kind, id: entry } = answer.owner;
    const [bookId] = corpus.byOwner.get(`${kind}:${entry}`) ?? [];
    if (bookId !== undefined) {
      const title = titleIn(corpus.byBook.get(bookId)?.[0], locale);
      return Response.json({ error: `${kind} ${entry} already opens ${title} (#${bookId}) -- match the row to that book` }, { status: 409 });
    }
  }

  const recorded = await setContributionMatch(game, id, answer, userId);
  if (!recorded) {
    return Response.json({ error: "no such readables contribution, or its page is already written" }, { status: 409 });
  }
  return Response.json({ ok: true, match: matchBook(recorded, corpus) });
}
