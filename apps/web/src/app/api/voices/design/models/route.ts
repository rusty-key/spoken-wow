/** The ElevenLabs models the caller's account offers, for a slot's sample settings. Free: the account read is memoised. */
import { readApiKey } from "@/lib/api-key";
import { generationRoster } from "@/lib/generation/status";
import { requireDesigner } from "@/lib/voice-design/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const key = await readApiKey(session.user.id).catch(() => null);
  if (!key) return Response.json({ models: null, error: null });
  const roster = await generationRoster({ apiKey: key }, lang);
  return Response.json({
    models: roster.error ? null : roster.models.map((model) => ({ id: model.id, name: model.name })),
    error: roster.error,
  });
}
