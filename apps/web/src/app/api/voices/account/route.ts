/**
 * Every voice in the caller's ElevenLabs account, for the picker that makes one a slot's voice.
 *
 * Each voice's `slot` says which slot it is named for, in any language. `pointed` is the voice
 * the caller pointed the asked-for slot at, which voices it instead of the named one.
 */
import { requireApiKey } from "@/lib/generation/authz";
import { requireVoiceViewer } from "@/lib/voices/authz";
import { listAccountVoices } from "@/lib/voices/elevenlabs";
import { pointersOf } from "@/lib/voices/pointers";
import { slotClones } from "@/lib/voices/slots";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { session, lang, denied } = await requireVoiceViewer(request);
  if (denied) return denied;
  const { key, denied: noKey } = await requireApiKey(session.user.id);
  if (noKey) return noKey;

  let voices;
  try {
    voices = await listAccountVoices({ apiKey: key });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: UPSTREAM_FAILED });
  }

  const slot = new URL(request.url).searchParams.get("slot");
  const [slotted, pointers] = await Promise.all([
    slotClones(voices.map((voice) => voice.name)),
    slot ? pointersOf(lang, session.user.id) : new Map<string, string>(),
  ]);
  return Response.json({
    pointed: (slot && pointers.get(slot)) ?? null,
    voices: voices.map((voice) => ({
      ...voice,
      slot: slotted.has(voice.name) ? voice.name : null,
    })),
  });
}
