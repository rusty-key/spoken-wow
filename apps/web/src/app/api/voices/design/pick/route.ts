/** A new version of a slot voiced by a voice already in the caller's ElevenLabs account. */
import { requireApiKey } from "@/lib/generation/authz";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { pickVersion } from "@/lib/voice-design/design";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  if (typeof body.slot !== "string" || typeof body.voiceId !== "string" || !body.voiceId) {
    return Response.json({ error: "say which slot and which voice" }, { status: 400 });
  }

  const { key, denied: noKey } = await requireApiKey(session.user.id, "elevenlabs");
  if (noKey) return noKey;
  try {
    return Response.json({ design: await pickVersion({ lang, slot: body.slot, voiceId: body.voiceId, userId: session.user.id, apiKey: key }) });
  } catch (error) {
    return failed(error);
  }
}
