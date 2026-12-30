import { storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { getVersions } from "@/lib/stories/handlers";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return withStoriesToken(request, "read", async () => {
    for (const name of new URL(request.url).searchParams.keys()) {
      if (name !== "version") return invalid(`unknown parameter ${name}: this takes version`);
    }
    return getVersions(request, await storyIdOf(params), false);
  });
}
