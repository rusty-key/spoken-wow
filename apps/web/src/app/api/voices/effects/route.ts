/**
 * The language's voice effects, `{ effects: { key: settings } }`. Site admin only: they change how
 * every clip of a voice in the pack sounds, and re-encode them.
 */
import { requireAdminSession } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { NoTeamError } from "@/lib/teams/store";
import { EffectsInputError, readEffects, validateEffects, writeEffects } from "@/lib/voices/effects";

export const dynamic = "force-dynamic";

/** Not requireAdmin: its AI gate is about generation, and effects apply to recorded packs too. */
async function guard(request: Request) {
  const { lang, denied } = await langParam(request);
  if (denied) return { lang: null, session: null, denied };
  const admin = await requireAdminSession();
  if (admin.denied) return { lang: null, session: null, denied: admin.denied };
  return { lang, session: admin.session, denied: null };
}

export async function GET(request: Request) {
  const { lang, denied } = await guard(request);
  if (denied) return denied;
  return Response.json({ lang, effects: await readEffects(lang) });
}

/** The whole map: an entry left out is removed. */
export async function PUT(request: Request) {
  const { lang, session, denied } = await guard(request);
  if (denied) return denied;
  let effects;
  try {
    effects = validateEffects((await request.json().catch(() => null))?.effects);
  } catch (error) {
    if (error instanceof EffectsInputError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
  try {
    await writeEffects(lang, effects, session.user.id);
  } catch (error) {
    if (error instanceof NoTeamError) return Response.json({ error: `${error.lang} has no team.` }, { status: 400 });
    throw error;
  }
  return Response.json({ lang, effects });
}
