/**
 * A moderator's answer to "which page is this?" for a readables contribution: a page in any
 * language, a place in a book, or a new book and the item or object that opens it. Stored on
 * the contribution; where there is no answer, the matcher's own decision stands. Refused once the
 * row's page is written, which is one-way.
 *
 * Gated on the row's language: whoever may edit it.
 */
import { requireCapability } from "@/lib/generation/authz";
import { BAD_BOOK_ANSWER, bookAnswerOf, recordBookAnswer } from "@/lib/contributions/moderate";
import { actingContribution } from "@/lib/contributions/acting";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { INT32_MAX } from "@/lib/npc/npc";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0 || id > INT32_MAX) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }
  const answer = bookAnswerOf(body);
  if (answer === undefined) {
    return Response.json({ error: BAD_BOOK_ANSWER }, { status: 400 });
  }

  // Permission before existence, as ../npc-identity does, so a member learns nothing about which ids exist.
  const place = await actingContribution(id);
  const { session, denied } = await requireCapability("text", (await knownLang(place?.locale)) ?? BASE_LANG);
  if (denied) return denied;
  if (!place) return Response.json({ error: "unknown contribution" }, { status: 404 });

  return recordBookAnswer(place, id, answer, session.user.id);
}
