/** A clip's live take: /api/stories/audio/mankriks-wife/ab12cd34-orc-male.mp3. */
import { BASE_LANG } from "@/lib/lang";
import { withStoriesSession } from "@/lib/stories/session";
import { isAddressableFile } from "@/lib/takes/files";
import { serveViewed } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

const EXTENSION = ".mp3";

export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return withStoriesSession(request, "work", async () => {
    const path = (await params).path.join("/");
    const file = path.slice(0, -EXTENSION.length);
    if (!path.endsWith(EXTENSION) || !(await isAddressableFile("stories", file, BASE_LANG))) {
      return new Response("no such clip", { status: 404 });
    }
    return serveViewed(request, "stories", file, BASE_LANG);
  });
}
