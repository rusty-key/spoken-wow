import { pageLang, pageTeam } from "@/lib/lang-server";
import { requireBackstage } from "@/lib/backstage";
import { aiAllowedIn } from "@/lib/teams/kind";
import type { Metadata } from "next";
import { Suspense } from "react";

import { Explorer } from "@/components/readables/Explorer";
import { listedBookFacets, isCorpusEmpty } from "@/lib/readables/catalogue";
import AudioPage, { AudioPageEmpty } from "@/components/catalogue/AudioPage";

export const metadata: Metadata = { title: "Readables · Spoken" };

/**
 * The book dropdown is derived from the corpus, so computing it here and passing it down
 * beats a round trip that would buy nothing but an empty dropdown on first paint.
 *
 * RENDERED PER REQUEST, not at build. The corpus is `book_line`, which changes whenever the
 * extract is re-run -- prerendering this would pin the dropdown to whatever the table said
 * when the image was built, and would need a database at build time to say even that.
 */
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  let books;
  try {
    books = await listedBookFacets(lang);
  } catch (error) {
    // Said on the page rather than thrown at it. On any database that has the migration and
    // no rows this is the normal state, and a stack trace is the wrong way to tell somebody
    // that the import has not been run.
    if (!isCorpusEmpty(error)) throw error;
    return (
      <AudioPage lang={lang} section="readables">
        <AudioPageEmpty>
            The readables corpus has not been loaded into this database yet, so there is nothing to
            show. It is extracted from the vmangos world database with{" "}
            <code className="text-foreground">make readables-extract</code> and imported with{" "}
            <code className="text-foreground">make readables-import</code>.
          </AudioPageEmpty>
      </AudioPage>
    );
  }

  // A new team starts a fresh explorer: the router would keep one team's rows under the other's address.
  const team = await pageTeam(lang);

  return (
    <AudioPage lang={lang} section="readables">
      {/* Suspense is required: Explorer calls useSearchParams(). */}
      {/* Outside the column: the explorer places its own search (capped) and table (wide). */}
      <Suspense>
        <Explorer key={team ?? ""} books={books} ai={await aiAllowedIn(lang)} />
      </Suspense>
    </AudioPage>
  );
}
