/**
 * PUT `?lang=` `{ url }`: the acting team's admin names the donation page of its packs in the
 * language, or takes it away with `url` null or empty. It ships with each section's next release.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireCapability } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { setPackDonation } from "@/lib/pack-donations/store";
import { donationUrl } from "@/lib/pack-donations/url";
import { releasesClosedFor } from "@/lib/releases/droplet";
import { TEAM_RELEASES_CLOSED } from "@/lib/releases/sections";
import { deletingResponse } from "@/lib/teams/deleting";
import { actingTeamRow } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { session, denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const team = await actingTeamRow(lang);
  if (!team) return Response.json({ error: "no team voices this language" }, { status: 404 });
  // Where releases are closed the page hides the link, so one set here could be neither seen nor cleared.
  if (releasesClosedFor(team)) return Response.json({ error: TEAM_RELEASES_CLOSED }, { status: 409 });

  const given = objectOf(await bodyOf(request))?.url;
  const cleared = given === null || (typeof given === "string" && given.trim() === "");
  const url = cleared ? null : donationUrl(given);
  if (!cleared && url === null) return bad("expected { url }: an https link to a donation page");
  try {
    await setPackDonation(team.id, lang, url, session.user.id);
  } catch (error) {
    const deleting = deletingResponse(error);
    if (deleting) return deleting;
    throw error;
  }
  return Response.json({ ok: true, url });
}
