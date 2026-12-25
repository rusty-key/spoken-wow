/**
 * The lines a player's race or class is written into, and making a clip that says a real one.
 * Site admins only, on their own fish.audio key. A clip is never a take: no pack or player gets it.
 */
import { requireApiKey } from "@/lib/generation/authz";
import { storageRefusalResponse } from "@/lib/blobs/keep";
import { requireInfill } from "@/lib/infill/guard";
import { InfillError, makeClip } from "@/lib/infill/make";
import { infillPage, infillTake } from "@/lib/infill/store";
import type { InfillFilter } from "@/lib/infill/types";
import { CLASSES, kindsIn, RACES, type Span } from "@/lib/infill/words";

export const dynamic = "force-dynamic";

const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T | null =>
  allowed.find((each) => each === value) ?? null;

export async function GET(request: Request) {
  const { denied } = await requireInfill(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const filter: InfillFilter = {
    kind: oneOf(params.get("kind"), ["race", "class"] as const) ?? "any",
    state: oneOf(params.get("state"), ["untried", "tried"] as const) ?? "any",
    q: (params.get("q") ?? "").slice(0, 200),
    page: Math.trunc(Number(params.get("page"))) || 1,
  };
  return Response.json(await infillPage(filter));
}

function spansFrom(value: unknown): Span[] | null {
  if (!Array.isArray(value)) return null;
  const spans = value.map((span) => ({ start: span?.start, end: span?.end }));
  return spans.every(({ start, end }) => Number.isFinite(start) && Number.isFinite(end)) ? spans : null;
}

/** `{ file, takeVersion, race, class, spans }`, one span per placeholder in the line's order. */
export async function POST(request: Request) {
  const { lang, session, denied } = await requireInfill(request);
  if (denied) return denied;
  const bad = (error: string, status = 400) => Response.json({ error }, { status });

  const body = await request.json().catch(() => null);
  const spans = spansFrom(body?.spans);
  if (typeof body?.file !== "string" || !spans) return bad("file and spans are required");
  const take = await infillTake(body.file);
  if (!take) return bad("No voiced line with $r or $c has this file.", 404);
  // The spans were placed on the take the page showed.
  if (take.version !== body.takeVersion) return bad("This line has a new take. Reload the page.", 409);
  const kinds = kindsIn(take.line.originalText);
  const reader = {
    race: kinds.includes("race") ? oneOf(body.race, RACES) : null,
    class: kinds.includes("class") ? oneOf(body.class, CLASSES) : null,
  };

  const refused = await storageRefusalResponse(lang);
  if (refused) return refused;
  const { key, denied: noKey } = await requireApiKey(session.user.id, "fish");
  if (noKey) return noKey;
  try {
    const made = await makeClip(body.file, take, reader, spans, session.user.id, { apiKey: key });
    return made.ok ? Response.json(made.clip) : bad(made.failure.message, made.failure.status);
  } catch (error) {
    if (error instanceof InfillError) return bad(error.message);
    throw error;
  }
}
