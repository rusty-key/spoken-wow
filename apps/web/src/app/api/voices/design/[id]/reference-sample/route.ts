/** Voice the slot's reference text in this version, on the holder's own ElevenLabs key. */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireApiKey } from "@/lib/generation/authz";
import { SettingsError, validateDirection } from "@/lib/generation/settings";
import { heldOpen } from "@/lib/held-open";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { sampleReference } from "@/lib/voice-design/sample";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const { key, denied: noKey } = await requireApiKey(session.user.id, "elevenlabs");
  if (noKey) return noKey;
  const body = objectOf(await bodyOf(request));
  const typed = typeof body?.direction === "string" ? body.direction.trim() : "";
  let direction: string | undefined;
  try {
    direction = typed ? validateDirection(typed, "direction") : undefined;
  } catch (error) {
    if (error instanceof SettingsError) return bad(error.message);
    throw error;
  }
  return heldOpen(async () => ({ design: await sampleReference({ lang, id, userId: session.user.id, apiKey: key, direction }) }), failed);
}
