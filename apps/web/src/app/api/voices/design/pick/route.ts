/** A new version of a slot voiced by a voice already in the caller's ElevenLabs account. */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireApiKey } from "@/lib/generation/authz";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { pickVersion } from "@/lib/voice-design/design";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = objectOf(await bodyOf(request)) ?? {};
  if (typeof body.slot !== "string" || typeof body.voiceId !== "string" || !body.voiceId) {
    return bad("say which slot and which voice");
  }

  const { key, denied: noKey } = await requireApiKey(session.user.id, "elevenlabs");
  if (noKey) return noKey;
  try {
    return Response.json({ design: await pickVersion({ lang, slot: body.slot, voiceId: body.voiceId, userId: session.user.id, apiKey: key }) });
  } catch (error) {
    return failed(error);
  }
}
