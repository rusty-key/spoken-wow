/**
 * `{ npcKind, npcId, direction }` sets an NPC's direction for the team worked in, in the `?lang=`
 * language, replacing the global one there; an empty `direction` clears it. Needs `configure`
 * there, since it outdates that team's takes.
 */
import { requireIn } from "@/lib/generation/authz";
import { applyLanguageDirection, readDirectionRequest } from "@/lib/npc/direction-request";
import { gameOf } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { lang, session, denied } = await requireIn(request, "configure");
  if (denied) return denied;
  const read = await readDirectionRequest(await gameOf(lang), request);
  if (read instanceof Response) return read;
  await applyLanguageDirection(read, lang, session.user.id);
  return Response.json({ direction: read.direction });
}
