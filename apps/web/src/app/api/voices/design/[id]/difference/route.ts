/**
 * `{ position, by, take? }`: how a sample line's take in this version differs from its live take,
 * or from version `take` of the line's takes, as Gemini hears it or Claude reads it, on the
 * caller's own key for that one. `{ reference: true, by }`: how its take of the reference text
 * differs from the game reference clip.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireApiKey } from "@/lib/generation/authz";
import { heldOpen } from "@/lib/held-open";
import { failed, requireDesigner } from "@/lib/voice-design/access";
import { differenceFromLive, differenceFromReference } from "@/lib/voice-design/difference";
import { isTakeVersion, JUDGE_KEY, JUDGES, type Judge } from "@/lib/voice-design/types";

export const dynamic = "force-dynamic";
// Claude at high effort reading a picture takes longer than Gemini listening.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context) {
  const { id } = await context.params;
  const { session, lang, denied } = await requireDesigner(request);
  if (denied) return denied;
  const body = objectOf(await bodyOf(request));
  const by = (body?.by ?? "gemini") as Judge;
  if (!JUDGES.includes(by)) return bad(`by is ${JUDGES.join(" or ")}`);
  const reference = body?.reference === true;
  const position = body?.position;
  const take = body?.take;
  if (reference) {
    if (position !== undefined || take !== undefined) return bad("the reference text has no position or take");
  } else {
    if (typeof position !== "number" || !Number.isInteger(position) || position < 0) return bad("position must be a sample line's position");
    if (take !== undefined && !isTakeVersion(take)) return bad("take must be a take's version");
  }
  const { key, denied: noKey } = await requireApiKey(session.user.id, JUDGE_KEY[by]);
  if (noKey) return noKey;
  return heldOpen(async () => {
    try {
      const difference = reference
        ? await differenceFromReference({ lang, id, apiKey: key, by })
        : await differenceFromLive({ lang, id, position: position as number, apiKey: key, by, take });
      return Response.json({ difference });
    } catch (error) {
      return failed(error);
    }
  });
}
