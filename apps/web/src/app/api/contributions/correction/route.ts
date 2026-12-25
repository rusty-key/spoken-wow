/**
 * Accepting a correction: the player's text taken as what the corpus line speaks
 * (lib/contributions/correction.ts). Rejecting one is resolve's plain status flip.
 *
 * Needs `text` in the language the player sent it in, English included: it changes the original,
 * unlike a team's override, which needs `regenerate`.
 *
 * `as: "wording"` keeps the corpus text and adds the player's as another wording of the
 * moment (acceptAsWording). Otherwise `lineId` and `variant`, where given, name the wording the
 * correction fixes; without them it is the closest one. `split`, "m" or "f", keeps both
 * instead, the player's text for that player gender and ours for the other. `text`, where given,
 * is the moderator's edit of the player's text, saved on the row before it is accepted. `drops`
 * are the player tokens a refusal named (`dropped`) and the moderator says our line has wrongly.
 */
import { acceptAsWording, acceptCorrection, editCorrectionText } from "@/lib/contributions/correction";
import { isReaderGender } from "@/lib/contributions/gender";
import { contributionLocale, rewriteWaitingTexts } from "@/lib/contributions/store";
import { DEFAULT_GAME } from "@/lib/game";
import { requireCapability } from "@/lib/generation/authz";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    id?: unknown;
    as?: unknown;
    lineId?: unknown;
    variant?: unknown;
    split?: unknown;
    text?: unknown;
    drops?: unknown;
  };

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  // The permission before the existence check, as resolve does, so a member learns nothing
  // about which ids exist.
  const locale = await contributionLocale(DEFAULT_GAME, id);
  const { session, denied } = await requireCapability("text", (await knownLang(locale)) ?? BASE_LANG);
  if (denied) return denied;
  if (locale === null) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  let previous: string | null = null;
  if (typeof body.text === "string") {
    const edited = await editCorrectionText(DEFAULT_GAME, id, body.text, session.user.id);
    if (!edited.ok) return Response.json({ error: edited.message, kind: edited.reason }, { status: 400 });
    previous = edited.previous;
  }

  const pick =
    typeof body.lineId === "string" && Number.isInteger(body.variant)
      ? { lineId: body.lineId, variant: body.variant as number }
      : undefined;
  const split = isReaderGender(body.split) ? body.split : undefined;
  const drops = Array.isArray(body.drops) ? body.drops.filter((token) => typeof token === "string") : [];
  const outcome =
    body.as === "wording"
      ? await acceptAsWording(DEFAULT_GAME, id, session.user.id)
      : await acceptCorrection(DEFAULT_GAME, id, session.user.id, pick, undefined, split, drops);
  if (!outcome.ok) {
    // A refused accept leaves the row as it was, the edit with it.
    if (previous !== null) await rewriteWaitingTexts(DEFAULT_GAME, [{ id, text: previous }]);
    if (outcome.reason === "not-found") {
      return Response.json({ error: "unknown contribution" }, { status: 404 });
    }
    return Response.json({ error: outcome.message, kind: outcome.reason, dropped: outcome.dropped }, { status: 409 });
  }
  return Response.json({ contribution: outcome.contribution });
}
