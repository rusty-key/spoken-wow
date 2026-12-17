/**
 * POST `?lang=` `{ approve }`: the acting team's admin decides one waiting developer character.
 * DELETE `?lang=` removes an approved one nobody asked to remove, such as a departed member's.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { decideCharacter, dropApproved } from "@/lib/developer-characters/store";
import { requireCapability } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { actingTeamRow } from "@/lib/teams/store";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { session, denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const body = objectOf(await bodyOf(request));
  if (!body || typeof body.approve !== "boolean") return bad("expected { approve: true or false }");

  const { id } = await params;
  const team = await actingTeamRow(lang);
  const decided = team && isUuid(id) ? await decideCharacter(team.id, id, body.approve, session.user.id) : false;
  if (!decided) return Response.json({ error: "no such character waiting" }, { status: 404 });
  return Response.json({ ok: true });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { denied } = await requireCapability("admin", lang);
  if (denied) return denied;

  const { id } = await params;
  const team = await actingTeamRow(lang);
  const dropped = team && isUuid(id) ? await dropApproved(team.id, id) : false;
  if (!dropped) return Response.json({ error: "no such character" }, { status: 404 });
  return Response.json({ ok: true });
}
