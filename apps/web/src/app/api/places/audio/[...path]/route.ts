/**
 * A places line's live take: /api/places/audio/1411/razor-hill.mp3.
 *
 * The guard is membership in the set of paths the catalogue can address, which is
 * traversal-proof by construction: a path either names a file some line owns or it does
 * not exist, and no amount of "../" produces a member of that set. Which take plays is the
 * row's `isCurrent`; the bytes are that take's archived file. `?team=<slug>` must name the
 * team the request acts in; with none it plays the reader's live take, or with
 * `?game=` that game's.
 */
import { langParam } from "@/lib/lang-server";
import { isAddressable } from "@/lib/places/audio";
import { gameOf } from "@/lib/teams/store";
import { gameParam, readingGame } from "@/lib/reports/reading";
import { serveViewed } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const rel = (await context.params).path.join("/");
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  const game = gameParam(new URL(request.url).searchParams.get("game"));
  const response = await readingGame(lang, game, async () => {
    if (!(await isAddressable(await gameOf(lang), rel))) return new Response("bad audio path", { status: 400 });
    return serveViewed(request, "places", rel.slice(0, -".mp3".length), lang);
  });
  return response ?? new Response("no such audio", { status: 404 });
}
