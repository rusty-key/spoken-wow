/**
 * What voicing some stories comes to: the clips it would queue and why others are left out. The
 * page prices it, and queues these ids once somebody agrees.
 */
import { BASE_LANG } from "@/lib/lang";
import { readPreference } from "@/lib/generation/preference";
import { planStories } from "@/lib/stories/plan";
import { selectionOf } from "@/lib/stories/selection";
import { withStoriesSession } from "@/lib/stories/session";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return withStoriesSession(request, "regenerate", async (userId) => {
    const body = await fieldsOf(request, ["ids", "tellers", "only"]);
    if (body instanceof Response) return body;
    const selection = selectionOf({ ids: body.ids, tellers: body.tellers, only: body.only });
    if ("error" in selection) return invalid(selection.error);
    const { provider } = await readPreference(userId, BASE_LANG);
    const { jobs, matched, dropped } = await planStories(selection, BASE_LANG, provider, userId);
    return Response.json({
      ids: jobs.map((job) => job.lineId),
      characters: jobs.reduce((sum, job) => sum + job.characters, 0),
      matched,
      skipped: dropped,
    });
  });
}
