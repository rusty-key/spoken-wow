import { fieldsOf, isVersion, noStory, storyAnswer, storyIdOf, withStoriesToken } from "@/lib/stories/api";
import { isStoryId } from "@/lib/stories/naming";
import { readStory, saveStory } from "@/lib/stories/store";
import { noteError } from "@/lib/text-api/apply";
import { invalid } from "@/lib/text-api/respond";

export const dynamic = "force-dynamic";

const MAX_BYTES = 256 * 1024;

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  return withStoriesToken(request, "read", async () => {
    if (new URL(request.url).search) return invalid("this takes no query string: /versions?version= gives an older one");
    const id = await storyIdOf(params);
    const story = await readStory(id);
    return story ? Response.json(storyAnswer(story)) : noStory(id);
  });
}

export async function PUT(request: Request, { params }: Params) {
  return withStoriesToken(request, "write", async ({ userId, tokenId }) => {
    const id = await storyIdOf(params);
    if (!isStoryId(id)) {
      return invalid(`${id} cannot be a story's id: use lowercase words joined by dashes, at most 64 characters`);
    }
    const size = (await request.clone().arrayBuffer()).byteLength;
    if (size > MAX_BYTES) {
      return Response.json({ error: `a story is at most ${MAX_BYTES} bytes, this is ${size}` }, { status: 413 });
    }
    const body = await fieldsOf(request, ["story", "expectedVersion", "note", "dryRun"]);
    if (body instanceof Response) return body;
    const { story: input, expectedVersion = null, note = null, dryRun = false } = body;
    if (input === undefined) return invalid("story is missing");
    if (expectedVersion !== null && !isVersion(expectedVersion)) {
      return invalid("expectedVersion must be a version number, or null for a new story");
    }
    const badNote = noteError(note);
    if (badNote) return invalid(badNote);
    if (typeof dryRun !== "boolean") return invalid("dryRun must be true or false");

    const { story, ...saved } = await saveStory({
      id,
      input,
      expectedVersion,
      note: note as string | null,
      by: userId,
      origin: "uploaded",
      dryRun,
      audit: { tokenId },
    });
    return Response.json({ ...storyAnswer(story), ...saved }, { status: saved.created && saved.wrote ? 201 : 200 });
  });
}
