import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import InfillLab from "@/components/back/InfillLab";
import { Contained } from "@/components/Width";
import { infillPage } from "@/lib/infill/store";
import { BASE_LANG } from "@/lib/lang";
import { pageLang } from "@/lib/lang-server";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";

export const metadata: Metadata = { title: "Infill · Spoken" };

export const dynamic = "force-dynamic";

/** Site owners only. An experiment, so its text is English alone rather than in the dictionaries. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) notFound();
  const { q } = await searchParams;
  const search = typeof q === "string" ? q : "";
  const english = (await pageLang(params)) === BASE_LANG;
  return (
    <main className="pb-36">
      <BackHeaderView
        tab="infill"
        description="Experimental. Replaces “traveler” or “adventurer” in a live take with a real race or class, using fish.audio's Drama 3. It spends from your own fish.audio balance. Nothing made here reaches a pack or a player yet."
      />
      {english ? (
        <InfillLab initial={await infillPage({ kind: "any", state: "any", q: search, page: 1 })} search={search} />
      ) : (
        <Contained className="pt-6">
          <p className="text-muted-foreground text-sm">Infill works on English lines only. Switch the page to English to use it.</p>
        </Contained>
      )}
    </main>
  );
}
