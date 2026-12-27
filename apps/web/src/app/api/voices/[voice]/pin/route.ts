/**
 * Whether the caller always has this voice spoken by fish.audio in the request's language.
 *
 * Open to whoever spends in the language, not only to who manages its voices: a pin moves
 * nobody's lines but the caller's.
 */
import { requireVoiceViewer } from "@/lib/voices/authz";
import { savePin } from "@/lib/voices/pins";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ voice: string }> }) {
  const { voice } = await context.params;
  const { session, lang, denied } = await requireVoiceViewer(request, voice);
  if (denied) return denied;

  const body = (await request.json().catch(() => null)) as { pinned?: unknown } | null;
  if (typeof body?.pinned !== "boolean") {
    return Response.json({ error: "pinned is true or false" }, { status: 400 });
  }
  if (!(await savePin(voice, lang, session.user.id, body.pinned))) {
    return Response.json({ error: "no reference to pin" }, { status: 404 });
  }
  return Response.json({ pinned: body.pinned });
}
