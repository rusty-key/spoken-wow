import { storyIdOf } from "@/lib/stories/api";
import { postRestore } from "@/lib/stories/handlers";
import { withStoriesSession } from "@/lib/stories/session";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return withStoriesSession(request, "work", async (userId) => postRestore(request, await storyIdOf(params), { userId }));
}
