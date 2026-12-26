/**
 * Changing many contributions' status in one request -- the moderator page's bulk buttons.
 *
 * The same verb as api/contributions/resolve, row for row, with the same refusals; one round
 * trip instead of one per row, and the rows resolved side by side on this end
 * (resolveContributions says how that stays safe).
 *
 * Permission is per row, by the language it was sent in, as the single route has it. A row the
 * viewer may not edit is answered the same as one that is not there, so a batch learns no more
 * about which ids exist than the single route does.
 *
 * Accepting readables rows in bulk takes only those the matcher places in a page that exists or
 * will (bulkAcceptable): an ambiguous, known, correction or new-book row is left as it is and
 * answered with why, one corpus read for the lot. Each accept is held to the match checked here,
 * so a row another accept turned into a correction meanwhile is refused, not written.
 *
 * Rejecting may carry one `reason` for every row ("Drop all" on a group), recorded on each row the
 * reject landed on; any other status clears the rows' reasons.
 */
import { mayIgnoreIn, requireCapability } from "@/lib/generation/authz";
import { actingContributions } from "@/lib/contributions/acting";
import { readablesContributions } from "@/lib/contributions/store";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { isStatus, RESOLVE_MANY_MAX, type ResolveManyResult } from "@/lib/contributions/contributions";
import { bulkAcceptable, loadBookCorpus, matchBook, type BookMatchResult } from "@/lib/contributions/book-match";
import { resolveContributions, type ResolveOutcome } from "@/lib/contributions/accept";
import { GAMES } from "@/lib/game";

export const dynamic = "force-dynamic";

const UNKNOWN = "unknown contribution";

const SKIPPED: Record<string, string> = {
  ambiguous: "Several pages could be this one -- pick it first.",
  known: "The corpus already has these words for this page.",
  correction: "This changes words the page already has -- accept it from the changes to lines we already have.",
  "new-book": "A new book is accepted one row at a time, so the title is checked first.",
};

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { ids?: unknown; status?: unknown; reason?: unknown };

  if (!isStatus(body.status)) {
    return Response.json({ error: "unknown status" }, { status: 400 });
  }
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(Number))] : [];
  if (ids.length === 0 || ids.length > RESOLVE_MANY_MAX || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    return Response.json({ error: `send 1 to ${RESOLVE_MANY_MAX} contribution ids` }, { status: 400 });
  }

  const places = await actingContributions(ids);
  const allowed = new Map<Lang, boolean>();
  const ignorable = new Set<Lang>();
  const langOf = new Map<string, Lang>();
  let userId: string | null = null;
  for (const locale of new Set([...places.values()].map((place) => place.locale))) {
    const lang = (await knownLang(locale)) ?? BASE_LANG;
    langOf.set(locale, lang);
    if (allowed.has(lang)) continue;
    const { session, denied } = await requireCapability("text", lang);
    allowed.set(lang, !denied);
    if (session) userId = session.user.id;
    // As the single route: rejecting a written row ignores its line.
    if (session && body.status === "rejected" && (await mayIgnoreIn(session, lang))) ignorable.add(lang);
  }
  // Nothing here the viewer may edit: answered as the single route answers it.
  if (userId === null) {
    const { denied } = await requireCapability("text", BASE_LANG);
    if (denied) return denied;
    return Response.json({ results: Object.fromEntries(ids.map((id) => [id, { ok: false, error: UNKNOWN }])) });
  }

  const permitted = ids.filter((id) => {
    const place = places.get(id);
    return place !== undefined && allowed.get(langOf.get(place.locale)!);
  });
  const skipped = new Map<number, string>();
  const outcomes = new Map<number, ResolveOutcome | Error>();
  for (const game of GAMES) {
    let own = permitted.filter((id) => places.get(id)!.game === game);
    if (own.length === 0) continue;
    const bookMatches = new Map<number, BookMatchResult>();
    const readables = body.status === "accepted" ? await readablesContributions(game, own) : [];
    if (readables.length > 0) {
      const corpus = await loadBookCorpus(game);
      for (const row of readables) {
        const match = matchBook(row, corpus);
        if (bulkAcceptable(match)) bookMatches.set(row.id, match);
        else skipped.set(row.id, SKIPPED[match.kind]);
      }
      own = own.filter((id) => !skipped.has(id));
    }
    const resolved = await resolveContributions(
      game,
      own,
      body.status,
      userId,
      (id) => ignorable.has(langOf.get(places.get(id)!.locale)!),
      bookMatches,
      typeof body.reason === "string" ? body.reason : null,
    );
    for (const [id, outcome] of resolved) outcomes.set(id, outcome);
  }

  const results: Record<number, ResolveManyResult> = {};
  for (const id of ids) {
    const outcome = outcomes.get(id);
    if (skipped.has(id)) {
      results[id] = { ok: false, error: skipped.get(id)! };
    } else if (!outcome || (!(outcome instanceof Error) && !outcome.ok && outcome.reason === "not-found")) {
      results[id] = { ok: false, error: UNKNOWN };
    } else if (outcome instanceof Error) {
      console.error(`resolving contribution ${id}`, outcome);
      results[id] = { ok: false, error: "That didn't go through -- try again." };
    } else if (!outcome.ok) {
      results[id] = { ok: false, error: outcome.message };
    } else {
      results[id] = { ok: true };
    }
  }
  return Response.json({ results });
}
