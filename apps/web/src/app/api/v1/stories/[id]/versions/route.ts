import { isVersion, noStory, storyAnswer, storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { readStory, storyVersions } from "@/lib/stories/store";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withStoriesToken(request, "read", async () => {
    const id = await storyIdOf(params);
    const query = new URL(request.url).searchParams;
    for (const name of query.keys()) {
      if (name !== "version") return invalid(`unknown parameter ${name}: this takes version`);
    }
    const asked = query.get("version");
    if (asked !== null) {
      const version = Number(asked);
      if (!isVersion(version)) return invalid("version must be a version number");
      const story = await readStory(id, version);
      return story
        ? Response.json(storyAnswer(story))
        : Response.json({ error: `${id} has no version ${version}` }, { status: 404 });
    }
    const versions = await storyVersions(id);
    if (versions.length === 0) return noStory(id);
    return Response.json({
      id,
      items: versions.map(({ version, isCurrent, origin, note, createdAt }) => ({
        version,
        isCurrent,
        origin,
        note,
        createdAt,
      })),
    });
  });
}
