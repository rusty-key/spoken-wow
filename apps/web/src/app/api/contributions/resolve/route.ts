/**
 * Changing a contribution's status.
 *
 * A sibling route, not a second verb on /api/contributions: that path's POST is open to the
 * whole internet and this one must never be. Whoever edits the language rather than an
 * admin, as on the reports side -- these are the people who already act on lines.
 *
 * Accepting may carry `text`, the reviewer's edit of what the player sent ("keep with fix").
 * Rejecting may carry `reason`, which the Rejected tab shows; any other status clears it. Both are
 * written in the resolve's own transaction (resolveContribution).
 */
import { mayIgnoreIn, requireCapability } from "@/lib/generation/authz";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { isStatus } from "@/lib/contributions/contributions";
import { resolveContribution, type SeenPick } from "@/lib/contributions/accept";
import { bookMatchOf } from "@/lib/contributions/book-match";
import { actingContribution } from "@/lib/contributions/acting";

export const dynamic = "force-dynamic";

/** The picked English line the reviewer saw (accept.ts SeenPick); undefined when the request names none. */
function seenPickOf(value: unknown): SeenPick | undefined {
  if (value === null) return null;
  const { lineId, replaces } = (value ?? {}) as Record<string, unknown>;
  return typeof lineId === "string" ? { lineId, replaces: typeof replaces === "string" ? replaces : null } : undefined;
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    id?: unknown;
    status?: unknown;
    bookMatch?: unknown;
    pick?: unknown;
    text?: unknown;
    reason?: unknown;
  };

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  if (!isStatus(body.status)) {
    return Response.json({ error: "unknown status" }, { status: 400 });
  }

  // Whoever may edit the language the player sent it in: accepting writes that language's
  // text, English like any other. The id is checked for existence only after the
  // permission, so a member learns nothing about which ids exist.
  const place = await actingContribution(id);
  const lang = (await knownLang(place?.locale)) ?? BASE_LANG;
  const { session, denied } = await requireCapability("text", lang);
  if (denied) return denied;
  if (!place) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  // Rejecting a row already written ignores its line, so it also takes what ignoring takes.
  const mayIgnore = body.status === "rejected" && (await mayIgnoreIn(session, lang));
  // A readables row's match as the moderator saw it: accepting refuses a row that now matches
  // otherwise, as the bulk route does.
  const bookMatch = bookMatchOf(body.bookMatch);
  const outcome = await resolveContribution(place.game, id, body.status, session.user.id, undefined, mayIgnore, bookMatch, {
    text: typeof body.text === "string" ? body.text : undefined,
    reason: typeof body.reason === "string" ? body.reason : null,
    pick: seenPickOf(body.pick),
  });
  if (!outcome.ok) {
    if (outcome.reason === "not-found") {
      return Response.json({ error: "unknown contribution" }, { status: 404 });
    }
    // needs-speaker and one-way are both refusals a moderator can act on -- 409, not 400: the
    // request was well-formed, the contribution's current state is what refuses it.
    const status = outcome.reason === "malformed" ? 400 : 409;
    return Response.json({ error: outcome.message, kind: outcome.reason }, { status });
  }

  return Response.json({ contribution: outcome.contribution });
}
