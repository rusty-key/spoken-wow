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
 * Rejecting may carry one `reason` for every row ("Drop all" on a group), recorded on each row the
 * reject landed on; any other status clears the rows' reasons.
 */
import { mayIgnoreIn, requireCapability } from "@/lib/generation/authz";
import { actingContributions } from "@/lib/contributions/acting";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { isStatus, RESOLVE_MANY_MAX, type ResolveManyResult } from "@/lib/contributions/contributions";
import { resolveMany, UNKNOWN } from "@/lib/contributions/moderate";

export const dynamic = "force-dynamic";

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
  const resolved = await resolveMany(places, permitted, body.status, userId, {
    reason: typeof body.reason === "string" ? body.reason : null,
    mayIgnore: (id) => ignorable.has(langOf.get(places.get(id)!.locale)!),
  });
  const results: Record<number, ResolveManyResult> = Object.fromEntries(
    ids.map((id) => [id, resolved.get(id) ?? { ok: false, error: UNKNOWN }]),
  );
  return Response.json({ results });
}
