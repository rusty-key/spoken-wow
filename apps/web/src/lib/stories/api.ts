/** What every story route of /api/v1 checks and answers the same way. */
import "server-only";

import { bodyOf, objectOf } from "@/lib/api-body";
import { seesFeature } from "@/lib/features";
import { DEFAULT_GAME } from "@/lib/game";
import { BASE_LANG } from "@/lib/lang";
import { gameOf } from "@/lib/teams/store";
import { withToken, type TokenContext } from "@/lib/text-api/guard";
import { decodeId, invalid } from "@/lib/text-api/respond";

import { StoryConflict, StoryInvalid, StoryMissing, type StoredStory } from "./store";

const MAX_INT = 2 ** 31 - 1;

/** A version Postgres can compare: a larger number would fail the query and not just miss. */
export const isVersion = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_INT;

export const noStory = (id: string) => Response.json({ error: `no story ${id}` }, { status: 404 });

/** Runs `work` for a token that may use stories, and answers what the store refuses. */
export async function withStoriesToken(
  request: Request,
  need: "read" | "write",
  work: (context: TokenContext) => Promise<Response>,
): Promise<Response> {
  return withToken(request, { need }, async (context) => {
    // The same answer as a section that does not exist, so nobody learns of it before its release.
    if (!seesFeature(context.role, "stories")) return Response.json({ error: "no section stories" }, { status: 404 });
    if (context.lang !== BASE_LANG) return invalid("stories are in English only: use an enUS token");
    if ((await gameOf(context.lang)) !== DEFAULT_GAME) return invalid("stories are for Classic teams only");
    if (need === "write" && !context.layers.original) {
      return Response.json({ error: `this token's owner does not hold text in ${context.lang}` }, { status: 403 });
    }
    try {
      return await work(context);
    } catch (error) {
      return storyFailure(error);
    }
  });
}

export function storyFailure(error: unknown): Response {
  if (error instanceof StoryInvalid) {
    return Response.json({ error: error.message, problems: error.problems }, { status: 422 });
  }
  if (error instanceof StoryConflict) {
    return Response.json({ error: error.message, currentVersion: error.currentVersion }, { status: 409 });
  }
  if (error instanceof StoryMissing) return Response.json({ error: error.message }, { status: 404 });
  throw error;
}

export async function storyIdOf(params: Promise<{ id: string }>): Promise<string> {
  return decodeId((await params).id);
}

/** The body when it holds `fields` and nothing else: a misspelt expectedVersion must not be ignored. */
export async function fieldsOf(request: Request, fields: string[]): Promise<Record<string, unknown> | Response> {
  const body = objectOf(await bodyOf(request));
  if (!body) return invalid("the body must be a JSON object");
  const unknown = Object.keys(body).find((name) => !fields.includes(name));
  return unknown === undefined ? body : invalid(`unknown field ${unknown}: this takes ${fields.join(", ")}`);
}

/** A stored story as the API gives it. `story` can be sent back as it is. */
export function storyAnswer({ id, version, doc, archivedAt, note, createdAt }: StoredStory) {
  return { id, version, story: doc, archivedAt, note, createdAt };
}
