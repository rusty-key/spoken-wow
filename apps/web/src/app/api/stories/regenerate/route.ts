/** Voice one clip and answer with its take. Anything larger goes through /api/regenerate/queue. */
import { requireSpeakerToKeep } from "@/lib/generation/authz";
import { isQueued } from "@/lib/generation/queue";
import { BASE_LANG } from "@/lib/lang";
import { parseStoryLineId, storyClipFile } from "@/lib/stories/naming";
import { regenerateStoryClip } from "@/lib/stories/regenerate";
import { withStoriesSession } from "@/lib/stories/session";
import { fieldsOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withStoriesSession(request, "regenerate", async (userId) => {
    const { speaker, denied } = await requireSpeakerToKeep(userId, BASE_LANG);
    if (denied) return denied;
    const body = await fieldsOf(request, ["lineId"]);
    if (body instanceof Response) return body;
    if (typeof body.lineId !== "string") return Response.json({ error: "lineId is required" }, { status: 400 });

    const parsed = parseStoryLineId(body.lineId);
    // The batch would voice it a second time, and be paid for it.
    const file = parsed?.teller && storyClipFile(parsed.story, parsed.key, parsed.teller.race, parsed.teller.gender);
    if (file && (await isQueued("stories", BASE_LANG, file))) {
      return Response.json({ error: "This clip is waiting in the queue already." }, { status: 409 });
    }
    const result = await regenerateStoryClip(body.lineId, userId, { speaker, lang: BASE_LANG });
    if (result.ok) return Response.json(result);
    const { message, kind, fatal, status } = result.failure;
    return Response.json({ error: message, kind, fatal }, { status });
  });
}
