import type { Metadata } from "next";
import { Suspense } from "react";

import { BarksExplorer } from "@/components/barks/BarksExplorer";
import AudioPage, { AudioPageEmpty } from "@/components/catalogue/AudioPage";
import { barkCatalogue } from "@/lib/barks/catalogue";
import { barkTypes } from "@/lib/barks/types";
import { requireBackstage, requireFeature } from "@/lib/backstage";
import { pageLang, pageTeam } from "@/lib/lang-server";
import { aiAllowedIn } from "@/lib/teams/kind";

export const metadata: Metadata = { title: "Barks · Spoken" };

/** Per request: the type list comes from the database, which a build cannot read. */
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  await requireFeature("barks");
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
  // A new team starts a fresh explorer: the router would keep one team's rows under the other's address.
  const team = await pageTeam(lang);
  return (
    <AudioPage lang={lang} section="barks">
      {/* Suspense is required: Explorer calls useSearchParams(). */}
      <Suspense>
        <BarksExplorer key={team ?? ""} types={types} ai={await aiAllowedIn(lang)} />
      </Suspense>
    </AudioPage>
  );
}
