/**
 * The game's voice sets and the NPC type that reads each, listed and given. Guarded by
 * `configure` in `?lang=`: a set's type decides which voice speaks for its NPCs.
 */
import { BarkSetMissing, BarkTypeUnknown, barkSets, setBarkSetType } from "@/lib/barks/sets";
import { parseBarkType } from "@/lib/contributions/naming";
import { requireIn } from "@/lib/generation/authz";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { denied } = await requireIn(request, "configure");
  if (denied) return denied;
  return Response.json({ sets: await barkSets() });
}

export async function PUT(request: Request) {
  const { session, denied } = await requireIn(request, "configure");
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (!Number.isInteger(body.setId)) return Response.json({ error: "setId must be an integer" }, { status: 400 });
  const type = typeof body.type === "string" ? parseBarkType(body.type) : null;
  if (!type) return Response.json({ error: "type must be race-gender or race-gender-flavor" }, { status: 400 });
  try {
    const written = await setBarkSetType(body.setId as number, type, session.user.id);
    return Response.json({ setId: body.setId, type: body.type, written });
  } catch (error) {
    if (error instanceof BarkSetMissing) return Response.json({ error: error.message }, { status: 404 });
    if (error instanceof BarkTypeUnknown) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
