/** Draft a slot's first version from its reference clip, on the caller's Gemini key. Spends nothing at ElevenLabs. */
import { requireApiKey } from "@/lib/generation/authz";
import { heldOpen } from "@/lib/held-open";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { draftFromClip } from "@/lib/voice-design/analyse";

export const dynamic = "force-dynamic";
// Gemini listening to a clip can take a minute or two.
export const maxDuration = 300;

export async function POST(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as { slot?: unknown };
  const slot = typeof body.slot === "string" ? body.slot : "";
  if (!slot) return Response.json({ error: "slot is required" }, { status: 400 });

  const { key, denied: noKey } = await requireApiKey(session.user.id, "gemini");
  if (noKey) return noKey;
  return heldOpen(async () => {
    try {
      return Response.json({ draft: await draftFromClip({ lang, slot, apiKey: key }) });
    } catch (error) {
      return failed(error);
    }
  });
}
