/**
 * GET `?lang=`: the developer characters the acting team's admin has to decide before releasing.
 * Open to whoever may release the language, as the release route is.
 */
import { waitingIn } from "@/lib/developer-characters/store";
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
  return Response.json({ characters: team ? await waitingIn(team.id) : [] });
}
