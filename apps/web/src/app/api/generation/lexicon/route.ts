/**
 * The pronunciation lexicon.
 *
 * The same boundary as the generation settings, and for the same reason: GET is
 * `regenerate`, because someone about to spend characters is entitled to know how the
 * names in their line will be said, and PATCH/POST are `configure`, because a phoneme rule
 * applies to everything anyone generates afterwards.
 *
 * PATCH stores one entry and POST uploads the whole lexicon. Apart, because every upload sends
 * every rule: someone confirming twenty names in a row needs twenty saves and one upload. Until
 * the POST the lexicon reads as `pending`, so an editor closed in between leaves a page that
 * says so and offers the upload.
 */
import { requireApiKey, requireIn } from "@/lib/generation/authz";
import { editLexicon, LexiconConflict, readLexicon, resync } from "@/lib/generation/dictionary";
import {
  EntryChanged,
  LexiconError,
  replaceEntry,
  validateEntry,
  type LexiconEntry,
} from "@/lib/generation/lexicon";
import { refusingNoTeam } from "@/lib/teams/no-team";

export const dynamic = "force-dynamic";

// Each language has a lexicon of its own (?lang=, English when absent): read by whoever
// regenerates in it, changed by whoever configures it.
export async function GET(request: Request) {
  const { lang, denied } = await requireIn(request, "regenerate");
  if (denied) return denied;
  return Response.json(await readLexicon(lang));
}

/**
 * Replace, add or remove one entry: `{ before, after }`, either of them null.
 *
 * 409 when the entry is no longer `before`, with what is stored now, so the editor can show it.
 */
export async function PATCH(request: Request) {
  const { session, lang, denied } = await requireIn(request, "configure");
  if (denied) return denied;

  // Refused before the save: without a key the entry could be stored but never uploaded, and
  // the page would show pronunciations no line is spoken with.
  const { denied: noKey } = await requireApiKey(session.user.id);
  if (noKey) return noKey;

  try {
    const { before, after } = await readEdit(request);
    return await refusingNoTeam(async () => {
      const { lexicon } = await editLexicon(
        lang,
        (current) => ({ entries: replaceEntry(current, before, after), result: null }),
        session.user.id,
      );
      return Response.json({ entry: after, sync: lexicon.sync });
    });
  } catch (error) {
    if (error instanceof LexiconError) return Response.json({ error: error.message }, { status: 400 });
    if (error instanceof EntryChanged) {
      return Response.json({ error: error.message, stored: error.stored }, { status: 409 });
    }
    if (error instanceof LexiconConflict) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}

async function readEdit(
  request: Request,
): Promise<{ before: LexiconEntry | null; after: LexiconEntry | null }> {
  const body = (await request.json().catch(() => null)) as { before?: unknown; after?: unknown } | null;
  const before = body?.before ? validateEntry(body.before) : null;
  const after = body?.after ? validateEntry(body.after) : null;
  if (!before && !after) throw new LexiconError("send the entry before, after, or both");
  return { before, after };
}

/** Upload the lexicon as it is stored. */
export async function POST(request: Request) {
  const { session, lang, denied } = await requireIn(request, "configure");
  if (denied) return denied;

  const { key, denied: noKey } = await requireApiKey(session.user.id);
  if (noKey) return noKey;

  return refusingNoTeam(async () => {
    const syncError = await resync({ apiKey: key }, lang);
    return Response.json({ ...(await readLexicon(lang)), syncError });
  });
}
