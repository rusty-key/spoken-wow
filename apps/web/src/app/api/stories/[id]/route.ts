import { storyIdOf } from "@/lib/stories/api";
import { getStory, putStory } from "@/lib/stories/handlers";
import { withStoriesSession } from "@/lib/stories/session";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return withStoriesSession(request, "work", async () => getStory(await storyIdOf(params)));
}

export async function PUT(request: Request, { params }: Params) {
  return withStoriesSession(request, "work", async (userId) =>
    putStory(request, await storyIdOf(params), { userId, origin: "edited" }),
  );
}
