/**
 * What one line should say instead of what the corpus says it says.
 *
 * `regenerate` in the language (`?lang=`), `record` in a voice actor team, matching voicing rather
 * than the lexicon: an override changes one file, and the person who would have to listen to the
 * result is the person voicing it. A lexicon rule, by contrast, applies to everything anyone generates afterwards.
 *
 * Keyed on the file, so the same whitelist that makes the audio routes traversal-proof decides
 * what may be written: a path either names a file some corpus line owns, or it does not exist.
 *
 * Text that branches on `$G` is written to the moment's lines instead (quests/moment-rewrite.ts):
 * both sides of a split moment, or a plain line split into them. That rewrites the original text,
 * so it also takes `text`.
 */
import { fileIndex } from "@/lib/audio";
import { requireOverride } from "@/lib/generation/authz";
import { viewerOf } from "@/lib/grants/store";
import { OriginalTextError } from "@/lib/original-text";
import { can } from "@/lib/permissions";
import { branchesOnPlayerGender } from "@/lib/player-words";
import { momentLines, rewriteMoment } from "@/lib/quests/moment-rewrite";
import { OverrideError, validateRewrite } from "@/lib/quests/override";
import { clearOverride, writeOverride } from "@/lib/quests/overrides";
import { QuestTextConflict } from "@/lib/quests/text";
import { gameOf } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

const SPLIT_NEEDS_TEXT = "Splitting a line by the reader's gender changes its original text, which takes the text grant.";
const SPLIT_IS_ORIGINAL = "A $g branch splits the line, which saves this text as its original. Give each side its override after the split.";

export async function PUT(request: Request) {
  const { session, lang, denied } = await requireOverride(request);
  if (denied) return denied;

  const game = await gameOf(lang);
  let draft;
  try {
    draft = validateRewrite(await request.json(), lang, game);
  } catch (error) {
    // A validation failure is the caller's fault and a JSON parse failure is too, so both are
    // 400 - but only OverrideError text is safe to hand back verbatim.
    const message = error instanceof OverrideError ? error.message : "invalid override body";
    return Response.json({ error: message }, { status: 400 });
  }

  const line = (await fileIndex(lang)).get(draft.file);
  if (!line) return Response.json({ error: "unknown file" }, { status: 404 });
  // An override changes what is spoken and leaves the original empty, so the addon would voice
  // words it has no text for. Filling the line in is a contribution's.
  if (line.skipReason === "untranslated") {
    return Response.json({ error: `this line has no ${lang} text yet` }, { status: 409 });
  }

  if (branchesOnPlayerGender(draft.text)) {
    // A split rewrites the moment's original lines, which every team voices: whoever holds
    // `text` may, whatever team they work in.
    if (!can(await viewerOf(session), "text", lang)) {
      return Response.json({ error: SPLIT_NEEDS_TEXT }, { status: 403 });
    }
    const variant = line.variant ?? 0;
    try {
      const rows = await momentLines(lang, line.lineId, variant);
      // The file is the corpus's, so its moment has lines unless they moved since it was indexed.
      if (rows.length === 0) return Response.json({ error: "unknown line" }, { status: 404 });
      const files = await rewriteMoment(game, lang, rows, variant, { text: draft.text, userId: session.user.id });
      return Response.json({ files });
    } catch (error) {
      if (error instanceof OverrideError) return Response.json({ error: error.message }, { status: 400 });
      if (error instanceof OriginalTextError) {
        return Response.json({ error: `${SPLIT_IS_ORIGINAL} ${error.message}` }, { status: 400 });
      }
      if (error instanceof QuestTextConflict) return Response.json({ error: error.message }, { status: 409 });
      throw error;
    }
  }

  const { override } = await writeOverride(lang, draft.file, draft.lineId, draft.text, session.user.id);
  return Response.json({ override });
}

export async function DELETE(request: Request) {
  const { session, lang, denied } = await requireOverride(request);
  if (denied) return denied;

  const file = new URL(request.url).searchParams.get("file");
  if (!file || !(await fileIndex(lang)).has(file)) {
    return Response.json({ error: "unknown file" }, { status: 404 });
  }

  // Answering 200 for a file that had no override: the caller asked for it to be gone and it
  // is gone, and a 404 would make "revert" fail on a second click.
  return Response.json({ removed: await clearOverride(lang, file, session.user.id) });
}
