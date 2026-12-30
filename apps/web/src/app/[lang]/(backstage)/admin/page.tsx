import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader, { AdminElsewhere } from "@/components/AdminHeader";
import TeamMatrix from "@/components/TeamMatrix";
import { adminLang } from "@/lib/admin/acted-lang";
import { viewerOf } from "@/lib/grants/store";
import { viewerTeams, visibleGrants, visibleInvites } from "@/lib/invites/listing";
import { langName } from "@/lib/lang";
import { textByTeam } from "@/lib/languages/store";
import { isAdmin, langsWhere } from "@/lib/permissions";
import { actingTeamRow, gameOf } from "@/lib/teams/store";
import { currentSession } from "@/lib/session";
import { pageTeam, readingLang } from "@/lib/lang-server";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";
import { Contained } from "@/components/Width";

export const metadata: Metadata = { title: "Team · Spoken" };

export const dynamic = "force-dynamic";

/**
 * Who works on the page's language and what each may do there, as a grid. The site admin's list
 * of every user is /back.
 *
 * The real access boundary is api/grants and the admin plugin's own routes; this decides
 * only what to draw. A 404 for everyone else: a member has no business learning it exists.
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

  const team = await adminLang(params, await searchParams, "/admin");
  const reading = await readingLang(team);
  if (!administered.includes(team)) return <AdminElsewhere lang={team} reading={reading} tab="team" />;
  const t = (await uiText(reading)).admin;

  const teams = await viewerTeams(viewer, session.user.id);
  const [grants, invites, byTeam] = await Promise.all([
    visibleGrants(viewer, teams, [team]),
    visibleInvites(viewer, teams, [team]),
    textByTeam(team),
  ]);
  return (
    <main className="pb-36">
      <AdminHeader
        lang={team}
        tab="team"
        description={
          isAdmin(viewer.role)
            ? fill(t.teamLedeAdmin, { lang: langName(team) })
            : fill(t.teamLedeOwn, { lang: langName(team) })
        }
      />
      <Contained className="pt-6">
        <TeamMatrix
          key={`${team}:${await pageTeam(team) ?? ""}`}
          lang={team}
          grants={grants}
          invites={invites}
          viewer={viewer}
          textByTeam={byTeam}
          currentUserId={session.user.id}
          teamKind={(await actingTeamRow(team))?.kind ?? "ai"}
          game={await gameOf(team)}
        />
      </Contained>
    </main>
  );
}
