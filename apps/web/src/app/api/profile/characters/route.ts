/** POST `{ team, guid, label? }` adds a developer character, pending until a team admin approves it. */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import {
  addCharacter,
  DuplicateCharacterError,
  InvalidGuidError,
  NotMemberError,
} from "@/lib/developer-characters/store";
import { currentSession } from "@/lib/session";
import type { TeamId } from "@/lib/teams/store";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

const LABEL_MAX = 64;

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const body = objectOf(await bodyOf(request));
  if (!body) return bad("expected { team, guid, label? }");

  const { team, guid, label } = body;
  if (typeof team !== "string" || !isUuid(team)) return bad("team is a team id");
  if (typeof guid !== "string") return bad(new InvalidGuidError().message);
  if (label !== undefined && label !== null && typeof label !== "string") return bad("label is text");
  const named = typeof label === "string" ? label.trim().slice(0, LABEL_MAX) || null : null;

  try {
    const added = await addCharacter(session.user.id, team as TeamId, guid.trim(), named);
    return Response.json(added, { status: 201 });
  } catch (error) {
    if (error instanceof InvalidGuidError) return bad(error.message);
    if (error instanceof NotMemberError) return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof DuplicateCharacterError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
