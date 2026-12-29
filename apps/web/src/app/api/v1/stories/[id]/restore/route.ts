import { fieldsOf, isVersion, storyAnswer, storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { restoreStory } from "@/lib/stories/store";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withStoriesToken(request, "write", async ({ userId, tokenId }) => {
    const id = await storyIdOf(params);
    const body = await fieldsOf(request, ["version"]);
    if (body instanceof Response) return body;
    if (!isVersion(body.version)) return invalid("version must be a version number");
    const story = await restoreStory({ id, version: body.version, by: userId, audit: { tokenId } });
    return Response.json(storyAnswer(story));
  });
}
