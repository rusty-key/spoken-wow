/**
 * Every voice in the caller's ElevenLabs account, for the picker that makes one a slot's voice.
 *
 * `slot` says which slot a voice is named for, in any language.
 */
import { requireApiKey } from "@/lib/generation/authz";
import { requireVoiceViewer } from "@/lib/voices/authz";
import { listAccountVoices } from "@/lib/voices/elevenlabs";
import { slotClones } from "@/lib/voices/slots";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { session, denied } = await requireVoiceViewer(request);
  if (denied) return denied;
  const { key, denied: noKey } = await requireApiKey(session.user.id);
  if (noKey) return noKey;

  let voices;
  try {
    voices = await listAccountVoices({ apiKey: key });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: UPSTREAM_FAILED });
  }

  const slotted = await slotClones(voices.map((voice) => voice.name));
  return Response.json({
    voices: voices.map((voice) => ({
      ...voice,
      slot: slotted.has(voice.name) ? voice.name : null,
    })),
  });
}
