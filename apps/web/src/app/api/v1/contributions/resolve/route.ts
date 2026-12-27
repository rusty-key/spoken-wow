/** One status for many contributions. Corrections are accepted one at a time, each saying what it does to our text. */
import { isStatus, RESOLVE_MANY_MAX, type ResolveManyResult } from "@/lib/contributions/contributions";
import { lineStates } from "@/lib/contributions/known";
import { resolveMany, UNKNOWN } from "@/lib/contributions/moderate";
import { contributionsIn } from "@/lib/contributions/store";
import { mayIgnore } from "@/lib/permissions";
import { gameOf } from "@/lib/teams/store";
import { withToken } from "@/lib/text-api/guard";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf, idOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

const CORRECTION = 'The corpus has other text for this line: accept it on its own, with "as": "fix" or "wording".';

export async function POST(request: Request) {
  return withToken(request, { need: "write", also: "text", noQuery: true }, async ({ lang, userId }, viewer) => {
    const body = await fieldsOf(request, ["ids", "status", "reason"]);
    if (body instanceof Response) return body;
    const { status, reason } = body;
    if (!isStatus(status)) return invalid("status must be accepted, rejected or new");
    if (reason !== undefined && (typeof reason !== "string" || status !== "rejected")) {
      return invalid("reason is text, and goes with rejected");
    }
    const ids = Array.isArray(body.ids) ? [...new Set(body.ids.map(idOf))] : [];
    if (ids.length === 0 || ids.length > RESOLVE_MANY_MAX || !ids.every((id) => id !== null)) {
      return invalid(`send 1 to ${RESOLVE_MANY_MAX} contribution ids`);
    }

    const game = await gameOf(lang);
    const rows = await contributionsIn(game, lang, ids);
    const results = new Map<number, ResolveManyResult>();
    if (status === "accepted") {
      // Accepting one as a new line writes nothing and still marks it accepted, losing the player's text.
      const states = await lineStates(game, rows);
      rows.forEach((row, index) => {
        if (states[index].kind === "changed") results.set(Number(row.id), { ok: false, error: CORRECTION });
      });
    }
    const own = rows.map((row) => Number(row.id)).filter((id) => !results.has(id));
    const allowed = status === "rejected" && mayIgnore(viewer, lang);
    const resolved = await resolveMany(new Map(own.map((id) => [id, { game, locale: lang }])), own, status, userId, {
      reason: reason ?? null,
      mayIgnore: () => allowed,
    });
    for (const [id, result] of resolved) results.set(id, result);
    return Response.json({
      lang,
      results: ids.map((id) => ({ id, ...(results.get(id) ?? { ok: false, error: UNKNOWN }) })),
    });
  });
}
