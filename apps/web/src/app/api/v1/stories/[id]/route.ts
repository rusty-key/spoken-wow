import { storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { clipsAnswer, getStory, putStory } from "@/lib/stories/handlers";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return withStoriesToken(request, "read", async () => {
    if (new URL(request.url).search) return invalid("this takes no query string: /versions?version= gives an older one");
    const id = await storyIdOf(params);
    const story = await getStory(id);
    return story.ok ? Response.json({ ...(await story.json()), clips: await clipsAnswer(id) }) : story;
  });
}

export async function PUT(request: Request, { params }: Params) {
  return withStoriesToken(request, "write", async ({ userId, tokenId }) =>
    putStory(request, await storyIdOf(params), { userId, origin: "uploaded", audit: { tokenId } }),
  );
}
