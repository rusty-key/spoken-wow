/**
 * PUT `?lang=` `{ pixels }`: the acting team's admin sets its pack icon for the section, as
 * base64 RGBA of a 64x64 image, top row first. DELETE `?lang=` puts the default back. Either
 * ships with the team's next release of the section.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireCapability } from "@/lib/generation/authz";
import { langParam } from "@/lib/lang-server";
import { clearPackIcon, setPackIcon } from "@/lib/pack-icons/store";
import { encodeIcon, ICON_SIZE } from "@/lib/pack-icons/tga";
import { isReleaseSection } from "@/lib/releases/sections";
import { actingTeamRow } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export async function PUT(request: Request, { params }: { params: Promise<{ section: string }> }) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { session, denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const { section } = await params;
  if (!isReleaseSection(section)) return Response.json({ error: "no such section" }, { status: 404 });
  const body = objectOf(await bodyOf(request));
  const pixels = typeof body?.pixels === "string" && BASE64.test(body.pixels) ? Buffer.from(body.pixels, "base64") : null;
  if (!pixels || pixels.length !== ICON_SIZE * ICON_SIZE * 4) return bad(`expected { pixels }: a ${ICON_SIZE}x${ICON_SIZE} image's RGBA, base64`);

  const team = await actingTeamRow(lang);
  if (!team) return Response.json({ error: "no team voices this language" }, { status: 404 });
  await setPackIcon(team.id, lang, section, encodeIcon(pixels), session.user.id);
  return Response.json({ ok: true });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ section: string }> }) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return unknown;
  const { denied } = await requireCapability("admin", lang);
  if (denied) return denied;
  const { section } = await params;
  if (!isReleaseSection(section)) return Response.json({ error: "no such section" }, { status: 404 });

  const team = await actingTeamRow(lang);
  if (team) await clearPackIcon(team.id, lang, section);
  return Response.json({ ok: true });
}
