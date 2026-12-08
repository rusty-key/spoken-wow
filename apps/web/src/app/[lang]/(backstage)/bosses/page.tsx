import { pageLang, pageTeam } from "@/lib/lang-server";
import { requireBackstage } from "@/lib/backstage";
import { aiAllowedIn } from "@/lib/teams/kind";
import type { Metadata } from "next";
import { Suspense } from "react";

import { BossesExplorer } from "@/components/bosses/BossesExplorer";
import { instanceFacets } from "@/lib/bosses/catalogue";
import AudioPage, { AudioPageEmpty } from "@/components/catalogue/AudioPage";

export const metadata: Metadata = { title: "Bosses · Spoken" };

/**
 * RENDERED PER REQUEST, not at build: the instance dropdown counts the stories written in the
 * page's language, which change with every edit, and a build has no database to read them from.
 */
export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  const instances = await instanceFacets(lang);

  // Every live boss is listed in every language, so no instances means no boss rows at all:
  // the intake has not been run against this database.
  if (instances.length === 0) {
    return (
      <AudioPage lang={lang} section="bosses">
        <AudioPageEmpty>
            The boss tables have not been loaded into this database yet, so there is nothing to
            show. They are seeded from the committed Lua by the one-off intake,{" "}
            <code className="text-foreground">import-boss-lore.mts</code>, and{" "}
            <code className="text-foreground">make bosses-check</code> passes once it has run.
          </AudioPageEmpty>
      </AudioPage>
    );
  }

  // A new team starts a fresh explorer: the router would keep one team's rows under the other's address.
  const team = await pageTeam(lang);

  return (
    <AudioPage lang={lang} section="bosses">
      {/* Suspense is required: Explorer calls useSearchParams(). */}
      <Suspense>
        <BossesExplorer key={team ?? ""} instances={instances} ai={await aiAllowedIn(lang)} />
      </Suspense>
    </AudioPage>
  );
}
