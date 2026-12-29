import { fieldsOf, storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { setArchived } from "@/lib/stories/store";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withStoriesToken(request, "write", async ({ userId, tokenId }) => {
    const id = await storyIdOf(params);
    const body = await fieldsOf(request, ["archived"]);
    if (body instanceof Response) return body;
    const { archived } = body;
    if (typeof archived !== "boolean") return invalid("archived must be true or false");
    await setArchived({ id, archived, by: userId, audit: { tokenId } });
    return Response.json({ id, archived });
  });
}
