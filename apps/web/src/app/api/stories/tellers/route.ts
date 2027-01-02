/** Who can tell a story, and with which of the acting team's voices. Changing it is a site admin's. */
import { readTellers, saveTellers, TellerError } from "@/lib/stories/tellers";
import { withStoriesSession } from "@/lib/stories/session";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf } from "@/lib/text-api/triage";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return withStoriesSession(request, "work", async () => Response.json({ tellers: await readTellers() }));
}

export async function PUT(request: Request) {
  return withStoriesSession(request, "site-admin", async (by) => {
    const body = await fieldsOf(request, ["tellers"]);
    if (body instanceof Response) return body;
    try {
      await saveTellers(body.tellers, by);
    } catch (error) {
      if (error instanceof TellerError) return invalid(error.message);
      throw error;
    }
    return Response.json({ tellers: await readTellers() });
  });
}
