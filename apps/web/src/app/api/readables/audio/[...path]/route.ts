/**
 * A book page's live take: /api/readables/audio/1381.mp3.
 *
 * The places route's shape and guard: membership in the set of paths the corpus can
 * address, traversal-proof by construction. Which take plays is the row's `isCurrent`;
 * the bytes are that take's archived file. `?team=<slug>` must name the team the
 * request acts in; with none it plays the reader's live take, or with
 * `?game=` that game's.
 */
import { isAddressable } from "@/lib/readables/audio";
import { langParam } from "@/lib/lang-server";
import { gameOf } from "@/lib/teams/store";
import { gameParam, readingGame } from "@/lib/reports/reading";
import { serveViewed } from "@/lib/teams/viewing";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const rel = (await context.params).path.join("/");
  // Addressable in English: a page's file name is its id, the same in every language, and
  // English is the corpus every page exists in.
  const { lang, denied } = await langParam(request);
  if (denied) return denied;
  const game = gameParam(new URL(request.url).searchParams.get("game"));
  const response = await readingGame(lang, game, async () => {
    if (!(await isAddressable(await gameOf(lang), rel))) return new Response("bad audio path", { status: 400 });
    return serveViewed(request, "readables", rel.slice(0, -".mp3".length), lang);
  });
  return response ?? new Response("no such audio", { status: 404 });
}
