/**
 * Fill a slot with a voice already in the caller's ElevenLabs account, by its id, renaming
 * nothing. The pointer voices only the caller's own lines, so it is open to anyone who may clone.
 */
import { recordActivity } from "@/lib/activity/store";
import { requireApiKey } from "@/lib/generation/authz";
import { invalidateStatus } from "@/lib/generation/status";
import { requireVoiceViewer } from "@/lib/voices/authz";
import { recordVoiceChange } from "@/lib/voices/changes";
import { recordClone } from "@/lib/voices/clones";
import { listAccountVoices } from "@/lib/voices/elevenlabs";
import { cloneName } from "@/lib/voices/clone-name";
import { clearPointer, pointVoice } from "@/lib/voices/pointers";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ voice: string }> };

export async function POST(request: Request, context: Context) {
  const { voice } = await context.params;
  const { session, lang, manager, denied } = await requireVoiceViewer(request, voice);
  if (denied) return denied;

  const { key, denied: noKey } = await requireApiKey(session.user.id);
  if (noKey) return noKey;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const voiceId = typeof body.voiceId === "string" ? body.voiceId : null;
  if (!voiceId) return Response.json({ error: "voiceId is required" }, { status: 400 });
  const silent = body.silent === true;

  let account;
  try {
    account = await listAccountVoices({ apiKey: key });
  } catch (error) {
    return Response.json({ error: message(error) }, { status: UPSTREAM_FAILED });
  }

  // A pointer at a voice the key cannot reach would leave the slot silent for the caller.
  const picked = account.find((candidate) => candidate.voiceId === voiceId);
  if (!picked) {
    return Response.json({ error: "that voice is not in your ElevenLabs account" }, { status: 404 });
  }

  // The voice named for the slot needs no pointer, and a stale one would outlive a later clone.
  if (picked.name === cloneName(voice, lang)) await clearPointer({ lang, slot: voice, userId: session.user.id });
  else await pointVoice({ lang, slot: voice, voiceId, userId: session.user.id });
  invalidateStatus();

  await recordActivity({
    kind: "voice.adopted",
    lang,
    actorId: session.user.id,
    subject: voice,
    detail: { voiceId, from: picked.name, ...(manager && silent ? { silent } : {}) },
  });

  const warnings: string[] = [];
  // An admin's only: a member's pointer voices nobody else's lines.
  if (manager && !silent) {
    try {
      await recordVoiceChange({ lang, slot: voice, voiceId, userId: session.user.id });
    } catch (error) {
      warnings.push(`the voice was adopted but its lines were not marked outdated: ${message(error)}`);
      console.error(`voice_change insert failed for ${voice}:`, error);
    }
  }

  // Provenance for an admin's; zero samples is what says it was adopted rather than cloned
  // from clips here.
  if (manager) {
    try {
      await recordClone({
        voice,
        voiceId,
        clonedBy: session.user.id,
        sampleCount: 0,
        sampleBytes: 0,
        lang,
      });
    } catch (error) {
      warnings.push(`the voice was adopted but its provenance was not recorded: ${message(error)}`);
      console.error(`voice_clone insert failed for ${voice}:`, error);
    }
  }

  return Response.json({ voice, voiceId, warning: warnings.join("; ") || undefined }, { status: 201 });
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
