import { storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { postRestore } from "@/lib/stories/handlers";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Params) {
  return withStoriesToken(request, "write", async ({ userId, tokenId }) =>
    postRestore(request, await storyIdOf(params), { userId, audit: { tokenId } }),
  );
}
