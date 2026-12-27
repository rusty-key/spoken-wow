/** Open to whoever spends in the language, not only its voice managers: a pin moves only the caller's lines. */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireVoiceViewer } from "@/lib/voices/authz";
import { savePin } from "@/lib/voices/pins";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ voice: string }> }) {
  const { voice } = await context.params;
  const { session, lang, denied } = await requireVoiceViewer(request, voice);
  if (denied) return denied;

  const pinned = objectOf(await bodyOf(request))?.pinned;
  if (typeof pinned !== "boolean") return bad("pinned is true or false");
  if (!(await savePin(voice, lang, session.user.id, pinned))) {
    return Response.json({ error: "no reference to pin" }, { status: 404 });
  }
  return Response.json({ pinned });
}
