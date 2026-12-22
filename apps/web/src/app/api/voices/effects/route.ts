/**
 * The language's voice effects, `{ effects: { key: settings } }`. Site admin only: they change how
 * every clip of a voice in the pack sounds, and re-encode them.
 */
import { requireAdmin } from "@/lib/generation/authz";
import { EffectsInputError, readEffects, validateEffects, writeEffects } from "@/lib/voices/effects";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const { lang, denied } = await requireAdmin(request);
  if (denied) return denied;
  return Response.json({ lang, effects: await readEffects(lang) });
}

/** The whole map: an entry left out is removed. */
export async function PUT(request: Request) {
  const { lang, session, denied } = await requireAdmin(request);
  if (denied) return denied;
  let effects;
  try {
    effects = validateEffects((await request.json().catch(() => null))?.effects);
  } catch (error) {
    if (error instanceof EffectsInputError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
  await writeEffects(lang, effects, session.user.id);
  return Response.json({ lang, effects });
}
