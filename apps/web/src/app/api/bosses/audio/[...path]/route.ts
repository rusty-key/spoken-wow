/**
 * A boss story's live take: /api/bosses/audio/36/edwin-vancleef.mp3.
 *
 * The guard is membership in the set of paths the catalogue addresses, which no amount of
 * "../" can produce a member of. A path no boss owns is a 404: there is nothing at it.
 * `?team=<slug>` must name the team the request acts in; with none it plays the reader's live
 * take.
 */
import { langParam } from "@/lib/lang-server";
import { isAddressable } from "@/lib/bosses/audio";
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
    if (!(await isAddressable(await gameOf(lang), rel))) return new Response("no such boss audio", { status: 404 });
    return serveViewed(request, "bosses", rel.slice(0, -".mp3".length), lang);
  });
  return response ?? new Response("no such audio", { status: 404 });
}
