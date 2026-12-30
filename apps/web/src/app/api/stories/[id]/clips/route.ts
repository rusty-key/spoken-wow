import { noStory, storyIdOf } from "@/lib/stories/api";
import { clipsAnswer } from "@/lib/stories/handlers";
import { isStoryId } from "@/lib/stories/naming";
import { withStoriesSession } from "@/lib/stories/session";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withStoriesSession(request, "work", async () => {
    const id = await storyIdOf(params);
    return isStoryId(id) ? Response.json({ clips: await clipsAnswer(id) }) : noStory(id);
  });
}
