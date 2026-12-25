/**
 * Who sent a contribution. Fetched on demand so senders' names stay out of the page payload.
 * Existence is checked only after the permission, so a member learns nothing about which ids
 * exist.
 */
import { requireCapability } from "@/lib/generation/authz";
import { contributionLocale, contributionSenders } from "@/lib/contributions/store";
import { DEFAULT_GAME } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: "unknown contribution" }, { status: 404 });
  }

  const locale = await contributionLocale(DEFAULT_GAME, id);
  const { denied } = await requireCapability("text", (await knownLang(locale)) ?? BASE_LANG);
  if (denied) return denied;

  const senders = locale === null ? null : await contributionSenders(DEFAULT_GAME, id);
  if (!senders) return Response.json({ error: "unknown contribution" }, { status: 404 });
  return Response.json(senders);
}
