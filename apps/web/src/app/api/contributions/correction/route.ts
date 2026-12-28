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
import { isReaderGender } from "@/lib/contributions/gender";
import { acceptCorrectionRequest } from "@/lib/contributions/moderate";
import { actingContribution } from "@/lib/contributions/acting";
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
  const place = await actingContribution(id);
  const { session, denied } = await requireCapability("text", (await knownLang(place?.locale)) ?? BASE_LANG);
  if (denied) return denied;
  if (!place) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  const pick =
    typeof body.lineId === "string" && Number.isInteger(body.variant)
      ? { lineId: body.lineId, variant: body.variant as number }
      : undefined;
  const { contribution, refused } = await acceptCorrectionRequest(place.game, id, session.user.id, {
    wording: body.as === "wording",
    pick,
    split: isReaderGender(body.split) ? body.split : undefined,
    text: typeof body.text === "string" ? body.text : undefined,
    drops: Array.isArray(body.drops) ? body.drops.filter((token) => typeof token === "string") : [],
  });
  if (refused) return refused;
  return Response.json({ contribution });
}
