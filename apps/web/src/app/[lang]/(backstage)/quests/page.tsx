import type { Metadata } from "next";
import { Suspense } from "react";

import Explorer from "@/components/Explorer";
import { facets } from "@/lib/facets";
import { pageLang } from "@/lib/lang-server";
import { requireBackstage } from "@/lib/backstage";
import AudioPage from "@/components/catalogue/AudioPage";
import { viewKey } from "@/lib/teams/view";
import { asViewed, teamView } from "@/lib/teams/viewing";

export const metadata: Metadata = { title: "Quests · Spoken" };

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  await requireBackstage(lang);
  const view = await teamView(lang, null);
  // Read here rather than fetched, so the filters are there on first paint; as the viewed team,
  // since its roster names the voices that can match.
  return (
    <AudioPage lang={lang} section="quests">
      {/* The explorer places its own search (in the column) and table (full width). */}
      <Suspense>
        <Explorer key={viewKey(view)} facets={await asViewed(lang, view.viewed, () => facets(lang))} {...view} />
      </Suspense>
    </AudioPage>
  );
}
