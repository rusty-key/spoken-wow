/** What the story routes do once their caller is let in: the site's and the Text API's alike. */
import "server-only";

import type { ApiAudit } from "@/lib/activity/kinds";
import { isDirty, loadDirtyContext } from "@/lib/generation/dirty";
import { BASE_LANG } from "@/lib/lang";
import { noteError } from "@/lib/text-api/apply";
import { invalid } from "@/lib/text-api/respond";
import { fieldsOf } from "@/lib/text-api/triage";

import { isVersion, noStory, storyAnswer } from "./api";
import { currentClips, withAudio } from "./clips";
import { isStoryId } from "./naming";
import { readStory, restoreStory, saveStory, setArchived, storyVersions } from "./store";
import type { Clip } from "./types";

const MAX_BYTES = 256 * 1024;

export type Writer = { userId: string; origin: "uploaded" | "edited"; audit?: ApiAudit };

export async function getStory(id: string, withClips = false): Promise<Response> {
  const story = isStoryId(id) ? await readStory(id) : null;
  if (!story) return noStory(id);
  return Response.json({ ...storyAnswer(story), ...(withClips && { clips: await clipsAnswer(id) }) });
}

/** Where the audio of each of a story's clips stands. None for an archived story. */
export async function clipsAnswer(id: string): Promise<Clip[]> {
  const [clips, dirt] = await Promise.all([
    currentClips(BASE_LANG, [id]).then(withAudio),
    loadDirtyContext("stories", BASE_LANG),
  ]);
  return clips.map(({ id: clip, key, race, gender, file, text, state, take }) => ({
    id: clip,
    line: key,
    teller: `${race}-${gender}`,
    file,
    state,
    dirty: take !== null && isDirty({ file, text, generatedAt: take.createdAt.getTime() }, dirt),
    version: take?.version ?? null,
    takes: take?.takes ?? 0,
  }));
}

export async function putStory(request: Request, id: string, writer: Writer): Promise<Response> {
  if (!isStoryId(id)) {
    return invalid(`${id} cannot be a story's id: use lowercase words joined by dashes, at most 64 characters, and none the site uses itself`);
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
    by: writer.userId,
    origin: writer.origin,
    dryRun,
    audit: writer.audit,
  });
  return Response.json({ ...storyAnswer(story), ...saved }, { status: saved.created && saved.wrote ? 201 : 200 });
}

/** The history, or one version's document with `?version=`. `named` adds who made each. */
export async function getVersions(request: Request, id: string, named: boolean): Promise<Response> {
  if (!isStoryId(id)) return noStory(id);
  const asked = new URL(request.url).searchParams.get("version");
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
    items: versions.map(({ version, isCurrent, origin, editedByName, note, createdAt }) => ({
      version,
      isCurrent,
      origin,
      ...(named && { editedByName }),
      note,
      createdAt,
    })),
  });
}

export async function postRestore(request: Request, id: string, writer: Omit<Writer, "origin">): Promise<Response> {
  const body = await fieldsOf(request, ["version"]);
  if (body instanceof Response) return body;
  if (!isVersion(body.version)) return invalid("version must be a version number");
  if (!isStoryId(id)) return noStory(id);
  const story = await restoreStory({ id, version: body.version, by: writer.userId, audit: writer.audit });
  return Response.json(storyAnswer(story));
}

export async function postArchive(request: Request, id: string, writer: Omit<Writer, "origin">): Promise<Response> {
  const body = await fieldsOf(request, ["archived"]);
  if (body instanceof Response) return body;
  const { archived } = body;
  if (typeof archived !== "boolean") return invalid("archived must be true or false");
  if (!isStoryId(id)) return noStory(id);
  await setArchived({ id, archived, by: writer.userId, audit: writer.audit });
  return Response.json({ id, archived });
}
