import { pageLang, pagePlace, readingLang } from "@/lib/lang-server";
import type { Game } from "@/lib/game";
import { withLang, type Lang } from "@/lib/lang";
import type { Metadata } from "next";
import Link from "@/components/LocaleLink";
import { notFound } from "next/navigation";

import ReportForm from "@/components/ReportForm";
import { packReleases } from "@/lib/releases/store";
import ListenFirst from "@/components/reports/ListenFirst";
import { audioRelPath } from "@/lib/readables/audio";
import { isCorpusEmpty, loadContext, pageHashFor, teamPageById } from "@/lib/readables/catalogue";
import { gameParam, readingGame } from "@/lib/reports/reading";
import { Contained } from "@/components/Width";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";

/**
 * One page of one book, and the form to complain about it.
 *
 * Where Spoken Readables' Report button sends people. The client cannot open a URL or post
 * anywhere, so what the addon can offer is an address to copy, and this is the page at the
 * end of it: the words they were just reading, the narration they were just hearing, and the
 * form already pointed at the right line -- which is the whole saving over telling them to
 * find it among 1,191 pages in the explorer.
 *
 * Deliberately not the explorer, for the reason the places and quests landing pages are not
 * either. Someone arriving from the game is a player, not a collaborator; flags, takes,
 * staleness and the regenerate controls are answers to questions they did not ask.
 *
 * The address is /readables/r/{key}: the pageTextID, or a minted page's n{uuid}. The key and
 * nothing else -- because the addon can build it from what it already has, with no per-page
 * table to ship and nothing to escape. docs/readables/AGENTS.md freezes both forms, which is
 * what makes the address safe to bake into a release. See SpokenReadables:ReportURL.
 */
type Params = { lang: string; pageId: string };

/** `?game=retail`, from Spoken on Retail: its text and takes, not Classic's. */
type Search = Promise<{ game?: string }>;

async function resolve(params: Promise<Params>) {
  const lang = await pageLang(params);
  const { pageId } = await params;
  try {
    return await teamPageById(pageId, lang);
  } catch (error) {
    // An unseeded corpus names no pages, so no address resolves to one. What a player
    // arriving from the game should see is the same page an unknown id gives them.
    if (isCorpusEmpty(error)) return undefined;
    throw error;
  }
}

async function words(params: Promise<Params>) {
  return (await uiText(await readingLang(await pageLang(params)))).reports.landing;
}

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Search;
}): Promise<Metadata> {
  const game = gameParam((await searchParams).game);
  const page = await readingGame(await pageLang(params), game, () => resolve(params));
  // notFound() belongs in the page, not here; this just declines to name a title.
  if (!page) return {};
  const t = await words(params);
  return {
    title: `${page.title} · Spoken`,
    description: fill(t.readables.description, { title: page.title }),
  };
}

export default async function Page({ params, searchParams }: { params: Promise<Params>; searchParams: Search }) {
  const lang = await pageLang(params);
  const game = gameParam((await searchParams).game);
  // Null where the game has no team here, whose pack is the only one the link can come from.
  return (await readingGame(lang, game, () => reportPage(lang, params, game))) ?? notFound();
}

async function reportPage(lang: Lang, params: Promise<Params>, game: Game | null) {
  const place = await pagePlace(lang);
  const dictionary = await uiText(await readingLang(lang));
  const t = dictionary.reports.landing;
  const row = dictionary.catalogue.row;
  const page = await resolve(params);
  if (!page) notFound();

  // The current take is the only thing here that is not derivable from the corpus row, and it
  // answers one question: is there narration to listen to before complaining about it.
  const [context, releases] = await Promise.all([loadContext(lang), packReleases("readables", lang)]);
  const take = context.takes.get(page.id);

  return (
    <main className="pt-8 pb-24">
      <Contained>
        <article className="max-w-2xl">
          <h1 className="text-xl font-semibold">{page.title}</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            {/* Only where there is more than one: "page 1 of 1" is noise on a letter, which is
                most of this corpus. The addon's queue label makes the same call. */}
            {page.pageCount > 1
              ? fill(t.readables.pageOf, { page: page.pageNumber, count: page.pageCount })
              : t.readables.onePage}
          </p>

          {take ? <ListenFirst className="mt-4" source="readables" recordedAt={take.generatedAt} releases={releases} /> : null}

          {take ? (
            // The native control rather than the explorer's Player: that one carries a rate
            // selector and keyboard wiring built for somebody working through a list. Here
            // there is one clip and one reason to play it.
            <audio
              controls
              preload="metadata"
              className="mt-4 w-full"
              // The take version busts the browser cache after a regeneration; without it
              // somebody sent back to check a fix would hear the clip they complained about.
              src={withLang(place, `/api/readables/audio/${audioRelPath(page.file)}?v=${take.version}${game ? `&game=${game}` : ""}`)}
            />
          ) : (
            <p className="text-muted-foreground mt-4 text-sm">
              {/* The 88 unvoiceable pages are not a gap anybody can fix, and saying so here
                  stops a report that no regeneration could answer. */}
              {page.generatable
                ? t.readables.noNarration
                : fill(t.readables.notNarrated, { reason: page.skipReason ?? t.readables.nothingToRead })}
            </p>
          )}

          <p className="mt-5 whitespace-pre-line">{page.text}</p>
          {/* Under the original, which is what the game shows, and only while the live take speaks it:
              until then the override is the team's work in progress and the narration says the original. */}
          {page.override && take && take.textHash === pageHashFor(page, take) && (
            <p className="mt-2 border-l-2 border-sky-400/60 pl-2 whitespace-pre-line" title={t.overrideTitle}>
              {page.override.text}
            </p>
          )}

          <section className="bg-muted mt-8 rounded-lg border p-4">
            <h2 className="font-medium">{row.report}</h2>
            <p className="text-muted-foreground mt-1 mb-3 text-xs">{t.readables.lede}</p>
            {/* The target is the page id, which is what the addon put in the address and what
                the endpoint resolves; the lineId is sent for the endpoint to ignore, exactly as
                the places form does. */}
            <ReportForm source="readables" target={page.key} lineId={page.id} game={game} fromGame />
          </section>

          <footer className="text-muted-foreground mt-8 text-sm">
            <Link href={`/readables?book=${page.bookId}`} className="hover:text-foreground">
              {fill(t.readables.browse, { title: page.title })}
            </Link>
            <p className="mt-2 text-xs">{t.readables.textNote}</p>
          </footer>
        </article>
      </Contained>
    </main>
  );
}
