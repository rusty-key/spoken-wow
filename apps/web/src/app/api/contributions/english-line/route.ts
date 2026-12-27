/**
 * A reviewer's answer to "which English line is this?" for a greeting the matcher found none for:
 * GET lists the English lines its NPC speaks, POST picks one or clears the pick. Stored on the
 * contribution; keeping the row then writes that line's translation (accept.ts).
 *
 * Gated on the row's language: whoever may edit it.
 */
import type { NextRequest } from "next/server";

import { requireCapability } from "@/lib/generation/authz";
import { actingContribution } from "@/lib/contributions/acting";
import { englishLinesFor, takesEnglishLine } from "@/lib/contributions/english-line";
import { contributionById, setContributionEnglishLine, type Contribution } from "@/lib/contributions/store";
import type { Game } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { INT32_MAX } from "@/lib/npc/npc";
import { readIgnores } from "@/lib/quests/ignores";

export const dynamic = "force-dynamic";

const unknown = () => Response.json({ error: "unknown contribution" }, { status: 404 });

/** The greeting a request names, once the viewer may edit its language, and its English lines. */
async function asked(rawId: unknown) {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0 || id > INT32_MAX) return { denied: unknown() };
  // Permission before existence, so a member learns nothing about which ids exist.
  const place = await actingContribution(id);
  const lang = (await knownLang(place?.locale)) ?? BASE_LANG;
  const { session, denied } = await requireCapability("text", lang);
  if (denied) return { denied };
  const row = place && (await contributionById(place.game, id));
  if (!row) return { denied: unknown() };
  if (!takesEnglishLine(row)) {
    return { denied: Response.json({ error: "only a greeting in another language translates an English line" }, { status: 409 }) };
  }
  const lines = async (game: Game, of: Contribution) => englishLinesFor(game, of, await readIgnores(lang));
  return { denied: null, session, game: place.game, row, lines };
}

export async function GET(request: NextRequest) {
  const { denied, game, row, lines } = await asked(request.nextUrl.searchParams.get("id"));
  if (denied) return denied;
  return Response.json({ lines: await lines(game, row) });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const lineId = body.clear === true ? null : body.lineId;
  if (lineId !== null && typeof lineId !== "string") {
    return Response.json({ error: "an English line, or clear" }, { status: 400 });
  }
  const { denied, session, game, row, lines } = await asked(body.id);
  if (denied) return denied;
  if (lineId !== null && !(await lines(game, row)).some((line) => line.lineId === lineId)) {
    return Response.json({ error: "that is not an English line this NPC speaks" }, { status: 400 });
  }
  if (!(await setContributionEnglishLine(game, row.id, lineId, session.user.id))) {
    return Response.json({ error: "this line is already decided" }, { status: 409 });
  }
  return Response.json({ ok: true });
}
