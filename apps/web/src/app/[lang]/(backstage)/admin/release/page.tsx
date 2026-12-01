import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader from "@/components/AdminHeader";
import DeveloperCharactersReview from "@/components/DeveloperCharactersReview";
import ReleasePanel from "@/components/ReleasePanel";
import { Contained } from "@/components/Width";
import { teamCharacters } from "@/lib/developer-characters/store";
import { viewerOf } from "@/lib/grants/store";
import { langName } from "@/lib/lang";
import { readingLang } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { fill } from "@/lib/site-text/format";
import { isAdmin, langsWhere } from "@/lib/permissions";
import { releasesClosedFor } from "@/lib/releases/droplet";
import { releaseView } from "@/lib/releases/view";
import { currentSession } from "@/lib/session";
import { actingTeamRow } from "@/lib/teams/store";

export const metadata: Metadata = { title: "Release · Spoken" };

export const dynamic = "force-dynamic";

/**
 * The `[lang]` segment is the site's language, so the language released comes from `?lang=`, the
 * first one administered when absent.
 */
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

  const t = (await uiText(await readingLang((await params).lang))).admin;
  const { lang: asked } = await searchParams;
  const lang = administered.find((code) => code === asked) ?? administered[0];
  const team = await actingTeamRow(lang);
  // Nothing below is shown while releases are closed for the team.
  const open = releasesClosedFor(team)
    ? null
    : await Promise.all([team ? teamCharacters(team.id) : [], releaseView(lang)]);

  return (
    <main className="pb-36">
      <AdminHeader
        lang={lang}
        administered={administered}
        global={isAdmin(viewer.role)}
        tab="release"
        description={fill(t.releaseLede, { lang: langName(lang) })}
      />
      <Contained className="pt-6">
        {open === null ? (
          <p className="text-muted-foreground text-sm">{t.releasesClosed}</p>
        ) : (
          <>
            {/* Decided before the release that ships them. */}
            <DeveloperCharactersReview key={`characters-${lang}`} lang={lang} initial={open[0]} />
            <ReleasePanel key={lang} lang={lang} initial={open[1]} />
          </>
        )}
      </Contained>
    </main>
  );
}
