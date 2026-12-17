/** The ElevenLabs models the caller's account offers, for a slot's sample settings. Free: the account read is memoised. */
import { readApiKey } from "@/lib/api-key";
import { generationRoster, modelOptions } from "@/lib/generation/status";
import { requireDesigner } from "@/lib/voice-design/access";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const key = await readApiKey(session.user.id).catch(() => null);
  return Response.json({ models: key ? modelOptions(await generationRoster({ apiKey: key }, lang)) : null });
}
