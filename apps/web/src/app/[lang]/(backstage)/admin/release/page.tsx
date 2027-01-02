import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader, { AdminElsewhere } from "@/components/AdminHeader";
import DeveloperCharactersReview from "@/components/DeveloperCharactersReview";
import PackDonation from "@/components/PackDonation";
import ReleasePanel from "@/components/ReleasePanel";
import { Contained } from "@/components/Width";
import { adminLang } from "@/lib/admin/acted-lang";
import { teamCharacters } from "@/lib/developer-characters/store";
import { viewerOf } from "@/lib/grants/store";
import { langName } from "@/lib/lang";
import { pageTeam, readingLang } from "@/lib/lang-server";
import { packDonation } from "@/lib/pack-donations/store";
import { packIcons } from "@/lib/pack-icons/store";
import { uiText } from "@/lib/ui-text";
import { fill } from "@/lib/site-text/format";
import { isAdmin, langsWhere } from "@/lib/permissions";
import { releasableSections } from "@/lib/releases/access";
import { releasesClosedFor, runsOnDroplet } from "@/lib/releases/droplet";
import { releaseView } from "@/lib/releases/view";
import { currentSession } from "@/lib/session";
import { actingTeamRow } from "@/lib/teams/store";

export const metadata: Metadata = { title: "Release · Spoken" };

export const dynamic = "force-dynamic";

/** Releases the page's language, as the team the header's switch picks. */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const session = await currentSession();
  const viewer = await viewerOf(session);
  const administered = langsWhere(viewer, "admin");
  if (!session || !viewer || administered.length === 0) notFound();

  const lang = await adminLang(params, await searchParams, "/admin/release");
  const reading = await readingLang(lang);
  if (!administered.includes(lang)) return <AdminElsewhere lang={lang} reading={reading} tab="release" />;
  const t = (await uiText(reading)).admin;
  const team = await actingTeamRow(lang);
  // Nothing below is shown while releases are closed for the team.
  const open = releasesClosedFor(team)
    ? null
    : await Promise.all([
        team ? teamCharacters(team.id) : [],
        releaseView(lang, await releasableSections(viewer, lang)),
        team ? packIcons(team.id, lang) : {},
        team ? packDonation(team.id, lang) : null,
      ]);
  // A new team starts the panels afresh: a client navigation keeps their state otherwise.
  const key = `${lang}:${(await pageTeam(lang)) ?? ""}`;

  return (
    <main className="pb-36">
      <AdminHeader
        lang={lang}
        tab="release"
        description={fill(t.releaseLede, { lang: langName(lang) })}
      />
      <Contained className="pt-6">
        {open === null ? (
          <p className="text-muted-foreground text-sm">{t.releasesClosed}</p>
        ) : (
          <>
            {/* Decided before the release that ships them. */}
            <DeveloperCharactersReview key={`characters-${key}`} initial={open[0]} />
            <ReleasePanel key={key} lang={lang} initial={open[1]} icons={open[2]} previewable={isAdmin(viewer.role) && !!team?.official && runsOnDroplet()} />
            {team && <PackDonation key={`donation-${key}`} initial={open[3]} />}
          </>
        )}
      </Contained>
    </main>
  );
}
