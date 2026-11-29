/**
 * GET the reader's developer characters and the teams they may add one to; POST
 * `{ team, guid, label? }` adds one, pending until a team admin of that team approves it.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import {
  addCharacter,
  charactersOf,
  DuplicateCharacterError,
  GUID_PATTERN,
  InvalidGuidError,
  memberTeams,
  NotMemberError,
} from "@/lib/developer-characters/store";
import { currentSession } from "@/lib/session";
import type { TeamId } from "@/lib/teams/store";
import { isUuid } from "@/lib/uuid";

export const dynamic = "force-dynamic";

const LABEL_MAX = 64;

export async function GET() {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const [teams, characters] = await Promise.all([memberTeams(session.user.id), charactersOf(session.user.id)]);
  return Response.json({ teams, characters });
}

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "not signed in" }, { status: 401 });
  const body = objectOf(await bodyOf(request));
  if (!body) return bad("expected { team, guid, label? }");

  const { team, guid, label } = body;
  if (typeof team !== "string" || !isUuid(team)) return bad("team is a team id");
  if (typeof guid !== "string" || !GUID_PATTERN.test(guid.trim())) return bad(new InvalidGuidError().message);
  if (label !== undefined && label !== null && typeof label !== "string") return bad("label is text");
  const named = typeof label === "string" ? label.trim().slice(0, LABEL_MAX) || null : null;

  try {
    const added = await addCharacter(session.user.id, team as TeamId, guid.trim(), named);
    return Response.json(added, { status: 201 });
  } catch (error) {
    if (error instanceof NotMemberError) return Response.json({ error: error.message }, { status: 403 });
    if (error instanceof DuplicateCharacterError) return Response.json({ error: error.message }, { status: 409 });
    throw error;
  }
}
