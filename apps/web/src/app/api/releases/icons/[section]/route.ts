/**
 * PUT `?lang=` `{ source }`: the acting team's admin sets its pack icon for the section, as a
 * base64 512x512 PNG, and gets back `{ tga }`, the game's file made from it, base64. DELETE
 * `?lang=` puts the default back. Either ships with the team's next release of the section.
 */
import { bad, bodyOf, objectOf } from "@/lib/api-body";
import { requireCapability } from "@/lib/generation/authz";
import { viewerOf } from "@/lib/grants/store";
import { langParam } from "@/lib/lang-server";
import { clearPackIcon, setPackIcon } from "@/lib/pack-icons/store";
import { iconFromSource } from "@/lib/pack-icons/source";
import { SOURCE_SIZE } from "@/lib/pack-icons/tga";
import { releasableSections } from "@/lib/releases/access";
import { releasesClosedFor } from "@/lib/releases/droplet";
import { TEAM_RELEASES_CLOSED } from "@/lib/releases/sections";
import { deletingResponse } from "@/lib/teams/deleting";
import { actingTeamRow } from "@/lib/teams/store";

export const dynamic = "force-dynamic";

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

// The schema's bound too; a 512x512 PNG is at most about 1 MB.
const MAX_SOURCE = 4 * 1024 * 1024;

type Params = { params: Promise<{ section: string }> };

/**
 * The admin's team and the section, or the refusal. Where its releases are closed the page hides
 * the icons, so one set here could be neither seen nor cleared.
 */
async function target(request: Request, { params }: Params) {
  const { lang, denied: unknown } = await langParam(request);
  if (unknown) return { refusal: unknown };
  const { session, denied } = await requireCapability("admin", lang);
  if (denied) return { refusal: denied };
  const asked = (await params).section;
  const section = (await releasableSections(await viewerOf(session), lang)).find((each) => each === asked);
  if (!section) return { refusal: Response.json({ error: "no such section" }, { status: 404 }) };
  const team = await actingTeamRow(lang);
  if (!team) return { refusal: Response.json({ error: "no team voices this language" }, { status: 404 }) };
  if (releasesClosedFor(team)) return { refusal: Response.json({ error: TEAM_RELEASES_CLOSED }, { status: 409 }) };
  return { lang, session, team, section };
}

async function written(write: () => Promise<unknown>, answer: Record<string, unknown> = {}): Promise<Response> {
  try {
    await write();
  } catch (error) {
    const deleting = deletingResponse(error);
    if (deleting) return deleting;
    throw error;
  }
  return Response.json({ ok: true, ...answer });
}

/** The PNG a body sends and the game's file made from it; null for anything else. */
function iconOf(body: Record<string, unknown> | null): { source: Buffer; tga: Uint8Array } | null {
  const source = typeof body?.source === "string" && BASE64.test(body.source) ? Buffer.from(body.source, "base64") : null;
  if (!source || source.length > MAX_SOURCE) return null;
  try {
    return { source, tga: iconFromSource(source) };
  } catch {
    return null;
  }
}

export async function PUT(request: Request, context: Params) {
  const found = await target(request, context);
  if (found.refusal) return found.refusal;
  const { lang, session, team, section } = found;
  const icon = iconOf(objectOf(await bodyOf(request)));
  if (!icon) return bad(`expected { source }: a ${SOURCE_SIZE}x${SOURCE_SIZE} PNG, base64`);
  return written(() => setPackIcon(team.id, lang, section, icon, session.user.id), {
    tga: Buffer.from(icon.tga).toString("base64"),
  });
}

export async function DELETE(request: Request, context: Params) {
  const found = await target(request, context);
  if (found.refusal) return found.refusal;
  const { lang, team, section } = found;
  return written(() => clearPackIcon(team.id, lang, section));
}
