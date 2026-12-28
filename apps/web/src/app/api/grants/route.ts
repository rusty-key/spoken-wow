/**
 * Who may do what in which language.
 *
 * A global admin sees and changes every grant. Somebody who is `admin` in a language sees and
 * changes their own team's grants there, and hands out its team capabilities into that team. An
 * admin of any team of the language also sees its text maintainers, and appoints them when the
 * language lets its teams (`textByTeam`).
 * lib/permissions.ts `canGrant` is the rule; this only applies it.
 */
import { headers } from "next/headers";

import { auth } from "@/lib/auth";
import { addGrants, listGrants, OtherTeamError, refusedGrant, removeGrant, userByEmail, viewerOf } from "@/lib/grants/store";
import { isGame, type Game } from "@/lib/game";
import { deletingResponse } from "@/lib/teams/deleting";
import { listingFor, notAllowed } from "@/lib/invites/listing";
import {
  createInvite,
  emailInvite,
  InviteExistsError,
  InviteRateError,
  InviteSendError,
  revokeOpenFor,
  normalEmail,
} from "@/lib/invites/store";
import type { Lang } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { isAdmin, isCapability, removesOwnAdmin, type Viewer } from "@/lib/permissions";
import { teamIn } from "@/lib/teams/acting";
import { actingTeamRow, gameOf, ownerOf, teamKindOf } from "@/lib/teams/store";
import { UPSTREAM_FAILED } from "@/lib/upstream-failed";

export const dynamic = "force-dynamic";

async function viewer(): Promise<{ viewer: Viewer; userId: string } | null> {
  const session = await auth.api.getSession({ headers: await headers() });
  const seen = await viewerOf(session);
  return session && seen ? { viewer: seen, userId: session.user.id } : null;
}

/** The Users page belongs to no team, so it names its games and is answered with every team's grants. */
const ofSite = (request: Request) => new URL(request.url).searchParams.get("site") === "1";

/** The games a request's `text` is for; null when the Users page names none the site voices. */
async function textGamesOf(site: boolean, lang: Lang, named: unknown): Promise<Game[] | null> {
  if (!site) return [await gameOf(lang)];
  return Array.isArray(named) && named.length > 0 && named.every(isGame) ? named : null;
}

const wrongGame = () => Response.json({ error: "game is not one the site voices" }, { status: 400 });

async function saved(who: { viewer: Viewer; userId: string }, site: boolean, extra: Record<string, unknown> = {}) {
  return site ? Response.json({ grants: await listGrants(), invites: [], ...extra }) : listingFor(who.viewer, who.userId, extra);
}

export async function GET() {
  const who = await viewer();
  return who ? listingFor(who.viewer, who.userId) : notAllowed();
}

export async function PUT(request: Request) {
  const who = await viewer();
  if (!who) return notAllowed();
  const site = ofSite(request);
  if (site && !isAdmin(who.viewer.role)) return notAllowed();

  const body = (await request.json().catch(() => ({}))) as {
    email?: unknown;
    lang?: unknown;
    capabilities?: unknown;
    games?: unknown;
  };
  const { email, capabilities } = body;
  const lang = await knownLang(body.lang);
  if (
    typeof email !== "string" ||
    !lang ||
    !Array.isArray(capabilities) ||
    capabilities.length === 0 ||
    !capabilities.every(isCapability)
  ) {
    return Response.json({ error: "expected { email, lang, capabilities: [...] }" }, { status: 400 });
  }
  const textGames = capabilities.includes("text") ? await textGamesOf(site, lang, body.games) : [];
  if (!textGames) return wrongGame();
  const address = normalEmail(email);
  if (!address) return Response.json({ error: `${email} is not an email address` }, { status: 400 });
  // By email, not by id: a language admin cannot list the users, and an address is what
  // a translator gives somebody when asking to be let in.
  const user = await userByEmail(address);
  // A site owner's grant lands in the target person's team, else the team the site owner acts
  // in, the one they picked included.
  const landing = isAdmin(who.viewer.role) && user ? ((await teamIn(user.id, lang)) ?? (await ownerOf(lang))) : undefined;
  // The kind that decides is the landing team's, which the acting team is not for a site owner.
  const kind = landing
    ? await teamKindOf(landing)
    : (await actingTeamRow(lang))?.kind;
  if (await refusedGrant(who.viewer, capabilities, lang, kind)) return notAllowed();
  // Null for an admin removed since their grants were read, who gives nothing: a language with one
  // team would otherwise take the grant for that team, whoever is acting.
  const granting = isAdmin(who.viewer.role) ? landing : await teamIn(who.userId, lang);
  if (granting === null) return notAllowed();

  if (user) {
    const team = granting;
    try {
      await addGrants(user.id, lang, capabilities, who.userId, {
        team,
        textGames,
        within: (client) => revokeOpenFor(client, lang, address, user.id, capabilities, who.userId),
      });
    } catch (error) {
      if (error instanceof OtherTeamError) return Response.json({ error: error.message }, { status: 409 });
      const deleting = deletingResponse(error);
      if (deleting) return deleting;
      throw error;
    }
    return saved(who, site, { invited: false });
  }

  // Nobody has registered as it: invite the address instead, into the inviter's team. A site
  // owner's joins the team they act in: the language's one team, else the one they picked.
  const team = granting ?? (await ownerOf(lang));
  if (!team) return Response.json({ error: `${lang} has no team to invite into` }, { status: 409 });
  try {
    await createInvite({
      email: address,
      lang,
      capabilities,
      invitedBy: who.userId,
      team,
      limited: !isAdmin(who.viewer.role),
      deliver: emailInvite,
    });
  } catch (error) {
    if (error instanceof InviteSendError) return Response.json({ error: error.message }, { status: UPSTREAM_FAILED });
    const deleting = deletingResponse(error);
    if (deleting) return deleting;
    if (error instanceof InviteExistsError || error instanceof InviteRateError) {
      if (error instanceof InviteRateError) console.warn(`invites: ${who.userId} refused: ${error.message}`);
      return Response.json({ error: error.message }, { status: error instanceof InviteExistsError ? 409 : 429 });
    }
    throw error;
  }
  return saved(who, site, { invited: true });
}

export async function DELETE(request: Request) {
  const who = await viewer();
  if (!who) return notAllowed();
  const site = ofSite(request);
  if (site && !isAdmin(who.viewer.role)) return notAllowed();

  const params = new URL(request.url).searchParams;
  const userId = params.get("userId");
  const lang = await knownLang(params.get("lang"));
  const capability = params.get("capability");
  if (!userId || !lang || !isCapability(capability)) {
    return Response.json({ error: "userId, lang and capability are required" }, { status: 400 });
  }
  const textGames = capability === "text" ? await textGamesOf(site, lang, params.getAll("game")) : [];
  if (!textGames) return wrongGame();
  // A site owner works on the target's team, not the one they act in.
  const theirTeam = isAdmin(who.viewer.role) ? await teamIn(userId, lang) : undefined;
  const kind = theirTeam ? await teamKindOf(theirTeam) : (await actingTeamRow(lang))?.kind;
  if (await refusedGrant(who.viewer, [capability], lang, kind)) return notAllowed();
  if (removesOwnAdmin(who.viewer, who.userId, userId, capability)) {
    return Response.json({ error: "you cannot remove your own admin" }, { status: 403 });
  }

  // A team admin takes away only what their own team gave; `text` is no team's. One removed since
  // their grants were read has no team, and removeGrant with none would take the row from any team.
  const team = isAdmin(who.viewer.role) ? undefined : await teamIn(who.userId, lang);
  if (team === null) return notAllowed();
  const theirs = team && capability !== "text" ? await teamIn(userId, lang) : null;
  if (theirs && theirs !== team) return notAllowed();
  await removeGrant(userId, lang, capability, who.userId, team, textGames[0]);
  return saved(who, site);
}
