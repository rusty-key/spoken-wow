/**
 * The site admin's decision on a body players saw an NPC drawn as (npc/suggestions.ts).
 *
 *   { id, action: "add", flavor, current, name }      a second body beside the NPC's own
 *   { id, action: "replace", flavor, current, name }  the NPC's one answer instead
 *   { id, action: "reject" }                          never suggested again
 *
 * `name` is { name, lang } or null: what to call an NPC that has no name yet.
 *
 * Admin only: the answer voices every line the NPC speaks, in every language.
 */
import { requireAdmin } from "@/lib/generation/authz";
import { clientLang } from "@/lib/lang";
import { INT32_MAX } from "@/lib/npc/npc";
import { decideBody, suggestedBody, type BodyDecision } from "@/lib/npc/suggestions";
import { gameOf } from "@/lib/teams/store";
import { loadRoster } from "@/lib/voices/roster-store";

export const dynamic = "force-dynamic";

const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

const REFUSALS = {
  "not-found": { status: 404, error: "that suggestion is gone or decided already; reload" },
  changed: { status: 409, error: "the NPC's answer changed meanwhile; reload to see it" },
  "no-body": { status: 409, error: "the NPC is neither a man nor a woman now: replace its answer instead" },
  split: { status: 409, error: "the NPC is split by body: add this one, or change its bodies under NPCs" },
} as const;

export async function POST(request: Request) {
  const { lang, session, denied } = await requireAdmin(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1 || id > INT32_MAX) return Response.json({ error: "unknown suggestion" }, { status: 400 });

  let decision: BodyDecision;
  if (body.action === "reject") {
    decision = { action: "reject" };
  } else if (body.action === "add" || body.action === "replace") {
    const suggested = await suggestedBody(await gameOf(lang), id);
    if (!suggested) return Response.json({ error: REFUSALS["not-found"].error }, { status: 404 });
    const flavor = text(body.flavor, 64);
    const refusal = (await loadRoster(lang)).isAnswer(suggested.race, suggested.gender, flavor);
    if (refusal) return Response.json({ error: refusal }, { status: 400 });
    const current = (body.current ?? {}) as Record<string, unknown>;
    const sent = (body.name ?? {}) as Record<string, unknown>;
    const name = text(sent.name, 200);
    const nameLang = typeof sent.lang === "string" ? clientLang(sent.lang) : null;
    if (name && !nameLang) return Response.json({ error: "a name needs the language it is in" }, { status: 400 });
    decision = {
      action: body.action,
      flavor,
      current: { race: text(current.race, 64), gender: text(current.gender, 16) },
      name: name && nameLang ? { name, lang: nameLang } : null,
    };
  } else {
    return Response.json({ error: "action is add, replace or reject" }, { status: 400 });
  }

  const outcome = await decideBody(id, decision, session.user.id, lang);
  if (outcome.ok) return Response.json({ ok: true });
  const { status, error } = REFUSALS[outcome.reason];
  return Response.json({ error }, { status });
}
