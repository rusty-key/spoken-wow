/**
 * GET `?lang=`: the developer characters the acting team's admin has to decide before releasing,
 * and the ones it ships now.
 * Open to whoever may release the language, as the release route is.
 */
import { approvedIn, waitingIn } from "@/lib/developer-characters/store";
import { requireCapability } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { actingTeamRow } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const team = await actingTeamRow(lang);
  if (!team) return Response.json({ characters: [], approved: [] });
  const [characters, approved] = await Promise.all([waitingIn(team.id), approvedIn(team.id)]);
  return Response.json({ characters, approved });
}
