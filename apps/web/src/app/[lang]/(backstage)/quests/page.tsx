import type { Metadata } from "next";
import { Suspense } from "react";

import Explorer from "@/components/Explorer";
import { facets } from "@/lib/facets";
import { pageLang, pageTeam } from "@/lib/lang-server";
import { requireBackstage } from "@/lib/backstage";
import { aiAllowedIn } from "@/lib/teams/kind";
import AudioPage from "@/components/catalogue/AudioPage";

export const metadata: Metadata = { title: "Quests · Spoken" };

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  // A new team starts a fresh explorer: the router would keep one team's rows under the other's address.
  const team = await pageTeam(lang);
  // Read here rather than fetched, so the filters are there on first paint.
  return (
    <AudioPage lang={lang} section="quests">
      {/* The explorer places its own search (in the column) and table (full width). */}
      <Suspense>
        <Explorer key={team ?? ""} facets={await facets(lang)} ai={await aiAllowedIn(lang)} />
      </Suspense>
    </AudioPage>
  );
}
