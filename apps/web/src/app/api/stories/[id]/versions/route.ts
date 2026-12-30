import { storyIdOf } from "@/lib/stories/api";
import { getVersions } from "@/lib/stories/handlers";
import { withStoriesSession } from "@/lib/stories/session";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return withStoriesSession(request, "work", async () => getVersions(request, await storyIdOf(params), true));
}
