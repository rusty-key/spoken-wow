/**
 * An admin's edits to the types an NPC can be (the Types tab of /npcs): add a type with or
 * without genders, give it a gender or a flavor, delete it, and choose the voice each
 * combination is read with. An edit is for the game of the team the admin works in.
 *
 * One route, an `action` per edit, because every edit answers with the whole roster: the tab
 * redraws from what is stored, not from what it hoped to store. A first gender or flavor for a
 * voice NPCs speak with answers 409 with what it would split, until `existing` says `map` or
 * `discard` (types-store.ts NeedsChoice).
 */
import { recordActivity } from "@/lib/activity/store";
import type { Game } from "@/lib/game";
import { requireAdmin } from "@/lib/generation/authz";
import { gameOf } from "@/lib/teams/store";
import { loadRoster } from "@/lib/voices/roster-store";
import {
  addFlavor,
  addGender,
  addType,
  assignVoice,
  deleteFlavor,
  deleteType,
  NeedsChoice,
  TypesError,
} from "@/lib/voices/types-store";

export const dynamic = "force-dynamic";

const ACTIONS: Record<string, (game: Game, body: Record<string, unknown>) => Promise<void>> = {
  "add-type": (game, b) => addType(game, b.key, b.genders),
  "delete-type": (game, b) => deleteType(game, b.key),
  "add-gender": (game, b) => addGender(game, b.race, b.gender, b.existing),
  "add-flavor": (game, b) => addFlavor(game, b.race, b.gender, b.flavor, b.existing),
  "delete-flavor": (game, b) => deleteFlavor(game, b.race, b.gender, b.flavor),
  "assign-voice": (game, b) => assignVoice(game, b.race, b.gender, b.flavor, b.voice),
};

export async function POST(request: Request) {
  const { lang, session, denied } = await requireAdmin(request);
  if (denied) return denied;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const action = typeof body.action === "string" ? ACTIONS[body.action] : undefined;
  if (!action) return Response.json({ error: "unknown action" }, { status: 400 });

  try {
    await action(await gameOf(lang), body);
  } catch (error) {
    if (error instanceof NeedsChoice) {
      return Response.json({ error: error.message, choice: error.choice }, { status: 409 });
    }
    if (error instanceof TypesError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }

  await recordActivity({
    kind: "type.changed",
    lang,
    actorId: session.user.id,
    subject: String(body.key ?? body.race ?? ""),
    detail: { action: String(body.action), gender: str(body.gender), flavor: str(body.flavor), voice: str(body.voice), existing: str(body.existing) },
  });
  return Response.json({ roster: (await loadRoster(lang)).data });
}

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}
