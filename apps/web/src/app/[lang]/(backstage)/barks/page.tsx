import type { Metadata } from "next";
import { Suspense } from "react";

import { BarksExplorer } from "@/components/barks/BarksExplorer";
import AudioPage, { AudioPageEmpty } from "@/components/catalogue/AudioPage";
import { barkCatalogue, barkTypes } from "@/lib/barks/catalogue";
import { pageLang } from "@/lib/lang-server";
import { teamView } from "@/lib/teams/viewing";
import { viewKey } from "@/lib/teams/view";

export const metadata: Metadata = { title: "Barks · Spoken" };

/** Per request: the type list comes from the database, which a build cannot read. */
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  const types = barkTypes(await barkCatalogue(lang));
  if (types.length === 0) {
    return (
      <AudioPage lang={lang} section="barks">
        <AudioPageEmpty>
          No barks have been loaded into this database yet. They come from{" "}
          <code className="text-foreground">make quests-import-barks</code>.
        </AudioPageEmpty>
      </AudioPage>
    );
  }
  // The acting team's own takes only: barks offer no other team's view.
  const view = await teamView(lang, null);
  return (
    <AudioPage lang={lang} section="barks">
      {/* Suspense is required: Explorer calls useSearchParams(). */}
      <Suspense>
        <BarksExplorer key={viewKey(view)} types={types} {...view} />
      </Suspense>
    </AudioPage>
  );
}
