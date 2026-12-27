/**
 * A moderator's answer to "which page is this?" for a readables contribution: a page in any
 * language, a place in a book, or a new book and the item or object that opens it. Stored on
 * the contribution; where there is no answer, the matcher's own decision stands. Refused once the
 * row's page is written, which is one-way.
 *
 * Gated on the row's language: whoever may edit it.
 */
import { namesOneBook } from "@readables-tools/lib/owners.mjs";

import { requireCapability } from "@/lib/generation/authz";
import { loadBookCorpus, matchBook, titleIn, type BookOwner } from "@/lib/contributions/book-match";
import { setContributionMatch, type BookAnswer } from "@/lib/contributions/store";
import { actingContribution } from "@/lib/contributions/acting";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { INT32_MAX } from "@/lib/npc/npc";

export const dynamic = "force-dynamic";

/** Undefined for an id nothing can have, and for the letter copy, which every letter shares. */
function ownerOf(value: unknown): BookOwner | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { kind, id } = value as Record<string, unknown>;
  if ((kind !== "item" && kind !== "object") || typeof id !== "number") return undefined;
  return Number.isInteger(id) && id > 0 && id <= INT32_MAX && namesOneBook(kind, id) ? { kind, id } : undefined;
}

function answerOf(body: Record<string, unknown>): BookAnswer | undefined {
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

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0 || id > INT32_MAX) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }
  const answer = answerOf(body);
  if (answer === undefined) {
    return Response.json({ error: "a page, a book and page number, a new book with the item or object that opens it, or clear" }, { status: 400 });
  }

  // Permission before existence, as ../npc-identity does, so a member learns nothing about which ids exist.
  const place = await actingContribution(id);
  const { session, denied } = await requireCapability("text", (await knownLang(place?.locale)) ?? BASE_LANG);
  if (denied) return denied;
  if (!place) return Response.json({ error: "unknown contribution" }, { status: 404 });

  const corpus = await loadBookCorpus(place.game);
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
      const title = titleIn(corpus.byBook.get(bookId)?.[0], place.locale);
      return Response.json({ error: `${kind} ${entry} already opens ${title} (#${bookId}) -- match the row to that book` }, { status: 409 });
    }
  }

  const recorded = await setContributionMatch(place.game, id, answer, session.user.id);
  if (!recorded) {
    return Response.json({ error: "no such readables contribution, or its page is already written" }, { status: 409 });
  }
  return Response.json({ ok: true, match: matchBook(recorded, corpus) });
}
