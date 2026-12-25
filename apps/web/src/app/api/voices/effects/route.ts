/**
 * Saves the language's voice effects, `{ effects: { key: settings } }`. Site admin only: they
 * change how every clip of a voice in the pack sounds, and re-encode them.
 */
import { requireAdminIn } from "@/lib/generation/authz";
import { NoTeamError } from "@/lib/teams/store";
import { EffectsInputError, validateEffects, writeEffects } from "@/lib/voices/effects";

export const dynamic = "force-dynamic";

/** The whole map: an entry left out is removed. */
export async function PUT(request: Request) {
  const { lang, session, denied } = await requireAdminIn(request);
  if (denied) return denied;
  try {
    const effects = validateEffects((await request.json().catch(() => null))?.effects);
    await writeEffects(lang, effects, session.user.id);
    return Response.json({ lang, effects });
  } catch (error) {
    if (error instanceof EffectsInputError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof NoTeamError) return Response.json({ error: `${error.lang} has no team.` }, { status: 400 });
    throw error;
  }
}
