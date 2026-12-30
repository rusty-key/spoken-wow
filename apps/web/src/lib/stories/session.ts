import "server-only";

import { backstageDenied, featureDenied } from "@/lib/backstage";
import { DEFAULT_GAME } from "@/lib/game";
import { requireAdminSession, requireIn } from "@/lib/generation/authz";
import { BASE_LANG } from "@/lib/lang";
import { langParam } from "@/lib/lang-server";
import { currentSession } from "@/lib/session";
import { gameOf } from "@/lib/teams/store";
import { refuseUnseenTeam } from "@/lib/teams/viewing";
import { invalid } from "@/lib/text-api/respond";

import { storyFailure } from "./api";

/** `read` is for anybody who sees Backstage. `text` and `regenerate` are grants in English. */
export type StoryNeed = "read" | "text" | "regenerate" | "site-admin";

async function refused(request: Request, need: StoryNeed): Promise<Response | null> {
  const closed = (await backstageDenied()) ?? (await featureDenied("stories"));
  if (closed) return closed;
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  if (lang !== BASE_LANG) return invalid("stories are in English only");
  const unseen = await refuseUnseenTeam(new URL(request.url).searchParams, lang);
  if (unseen) return unseen;
  if ((await gameOf(lang)) !== DEFAULT_GAME) return invalid("stories are for Classic teams only");
  if (need === "site-admin") return (await requireAdminSession()).denied;
  if (need === "read") return null;
  return (await requireIn(request, need)).denied;
}

/** The site's counterpart of withStoriesToken. */
export async function withStoriesSession(
  request: Request,
  need: StoryNeed,
  work: (userId: string) => Promise<Response>,
): Promise<Response> {
  const denied = await refused(request, need);
  if (denied) return denied;
  const session = await currentSession();
  try {
    return await work(session!.user.id);
  } catch (error) {
    return storyFailure(error);
  }
}
