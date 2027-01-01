/**
 * BroadcastText rows read from a player's DBCache.bin, for one client language.
 *
 * The page parses the cache in the browser (lib/broadcast/cache.ts) and posts only the rows.
 * Signed-in only, unlike a contribution: these rows decide which line a text in another
 * language belongs to, and one sent here replaces the text already kept, so whoever sent them
 * has to be someone we can ask. Rows shared with no account only fill gaps.
 */
import { languageName, otherLanguage } from "@/lib/broadcast/language";
import { relinkGossip } from "@/lib/broadcast/relink";
import { isBroadcastRow, recordUpload, uniqueById } from "@/lib/broadcast/store";
import { DEFAULT_GAME, isGame } from "@/lib/game";
import { BASE_LANG, isClientLang, langName } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { currentSession } from "@/lib/session";

export const dynamic = "force-dynamic";

// A long-played client caches a few thousand rows; one file is never near this.
const MAX_TEXTS = 20_000;

export async function POST(request: Request) {
  const session = await currentSession();
  if (!session) return Response.json({ error: "sign in to send a cache" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as
    | { lang?: unknown; game?: unknown; build?: unknown; texts?: unknown }
    | null;
  const lang = await knownLang(body?.lang);
  // A cache is written by a game client, and not one in a language no client runs in.
  if (!lang || !isClientLang(lang)) return Response.json({ error: "unknown language" }, { status: 400 });
  // Asked for, like the language: a cache holds a bare build number, which every client's shares.
  const game = isGame(body?.game) ? body.game : DEFAULT_GAME;
  const raw = body?.build;
  const build = typeof raw === "number" && Number.isInteger(raw) && raw > 0 ? raw : null;
  if (!Array.isArray(body?.texts) || body.texts.length > MAX_TEXTS) {
    return Response.json({ error: "expected { lang, build, texts: [...] }" }, { status: 400 });
  }

  const texts = uniqueById(body.texts.filter(isBroadcastRow));

  // An unsure one the page has asked the player about, so it is taken.
  const other = otherLanguage(lang, texts);
  if (other?.sure) {
    return Response.json(
      { error: `these read like ${languageName(other.language, BASE_LANG)}, not ${langName(lang)} -- pick the language of the folder they came from` },
      { status: 400 },
    );
  }

  const recorded = await recordUpload(game, session.user.id, lang, build, texts);
  // New texts can name lines that had no id, and so tie a moment minted twice. The upload is
  // already stored, so a relink that fails is left to the next one.
  await relinkGossip(game, { lang }).catch((error) => console.error("relink after a cache upload failed", error));
  return Response.json(recorded);
}
