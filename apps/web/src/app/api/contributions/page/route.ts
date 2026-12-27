/**
 * A moderator's answer to "which page is this?" for a readables contribution: a page in any
 * language, a place in a book, or a new book. Stored on the contribution; where there is no
 * answer, the matcher's own decision stands. Refused once the row's page is written, which is
 * one-way.
 *
 * GET searches the books an answer may name (lib/contributions/book-search.ts).
 *
 * Gated on the row's language: whoever may edit it.
 */
import type { NextRequest } from "next/server";

import { requireCapability } from "@/lib/generation/authz";
import { loadBookCorpus, matchBook } from "@/lib/contributions/book-match";
import { searchBooks } from "@/lib/contributions/book-search";
import { setContributionMatch, type BookAnswer } from "@/lib/contributions/store";
import { actingContribution } from "@/lib/contributions/acting";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { INT32_MAX } from "@/lib/npc/npc";

export const dynamic = "force-dynamic";

const isPageNumber = (value: number) => Number.isInteger(value) && value > 0 && value <= 1000;

function answerOf(body: Record<string, unknown>): BookAnswer | undefined {
  if (body.clear === true) return null;
  if (body.newBook === true) return { newBook: true };
  if (typeof body.lineId === "string" && /^b:(\d+|n[0-9a-f-]{36})$/.test(body.lineId)) return { lineId: body.lineId };
  if (typeof body.bookId === "string" && typeof body.pageNumber === "number"
      && isPageNumber(body.pageNumber)) {
    return { bookId: body.bookId, pageNumber: body.pageNumber };
  }
  return undefined;
}

const unknown = () => Response.json({ error: "unknown contribution" }, { status: 404 });

const isId = (id: number) => Number.isInteger(id) && id > 0 && id <= INT32_MAX;

/** The contribution a request names, once the viewer may edit its language. */
async function asked(id: number) {
  // Permission before existence, as ../npc-identity does, so a member learns nothing about which ids exist.
  const place = await actingContribution(id);
  const { session, denied } = await requireCapability("text", (await knownLang(place?.locale)) ?? BASE_LANG);
  if (denied) return { denied };
  if (!place) return { denied: unknown() };
  return { denied: null, session, place };
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const id = Number(params.get("id"));
  if (!isId(id)) return unknown();
  const pageNumber = Number(params.get("page") ?? 1);
  if (!isPageNumber(pageNumber)) return Response.json({ error: "a page number" }, { status: 400 });
  const { denied, place } = await asked(id);
  if (denied) return denied;
  return Response.json(
    searchBooks(await loadBookCorpus(place.game), { locale: place.locale, pageNumber }, params.get("q") ?? ""),
  );
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id);
  if (!isId(id)) return unknown();
  const answer = answerOf(body);
  if (answer === undefined) {
    return Response.json({ error: "a page, a book and page number, a new book, or clear" }, { status: 400 });
  }

  const { denied, session, place } = await asked(id);
  if (denied) return denied;

  const corpus = await loadBookCorpus(place.game);
  if (answer && "lineId" in answer && !corpus.pages.some((p) => p.lineId === answer.lineId)) {
    return Response.json({ error: `${answer.lineId} is not a page` }, { status: 400 });
  }
  if (answer && "bookId" in answer && !corpus.pages.some((p) => p.bookId === answer.bookId)) {
    return Response.json({ error: `there is no book ${answer.bookId}` }, { status: 400 });
  }

  const recorded = await setContributionMatch(place.game, id, answer, session.user.id);
  if (!recorded) {
    return Response.json({ error: "no such readables contribution, or its page is already written" }, { status: 409 });
  }
  return Response.json({ ok: true, match: matchBook(recorded, corpus) });
}
