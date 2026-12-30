/**
 * Invitations to work on a language, for an address that has no account (migration 0111).
 *
 * Only the token's SHA-256 is kept, so a token cannot be handed back after the call that made
 * it; a resend therefore mints a new one. Each act is logged here, in the act's transaction.
 */
import "server-only";

import type { ClientBase, PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { actAs, ALL_TEAMS, db, inTransaction, query } from "@/lib/db";
import { sendInviteEmail } from "@/lib/email";
import { addGrants, grantsOf, OtherTeamError, refusedGrant, viewerById } from "@/lib/grants/store";
import { langName, type Lang } from "@/lib/lang";
import { knownLang } from "@/lib/languages/catalogue";
import { capabilityLabel, isAdmin, isCapability, type Capability } from "@/lib/permissions";
import { hashSecret as hashOf, mintSecret as newToken } from "@/lib/secret-token";
import { SITE } from "@/lib/site";
import { teamIn } from "@/lib/teams/acting";
import { gameOfTeam, teamKindOf, type TeamId } from "@/lib/teams/store";

export const INVITE_DAYS = 14;
export const INVITES_PER_DAY = 20;
export const RESEND_GAP_MS = 10 * 60_000;
export const MAX_SENDS = 5;

export type InviteRow = {
  id: string;
  email: string;
  lang: string;
  capabilities: Capability[];
  invitedById: string;
  invitedByName: string | null;
  /** The team accepting it joins. */
  teamId: TeamId;
  createdAt: string;
  sentAt: string;
  expiresAt: string;
  expired: boolean;
};

export type InviteLookup = InviteRow & {
  acceptedBy: string | null;
  state: "pending" | "expired" | "accepted" | "revoked";
};

export class InviteExistsError extends Error {
  /** `elsewhere`: the open invite joins another team, whose admin alone can resend or revoke it. */
  constructor(elsewhere = false) {
    super(
      elsewhere
        ? "That address is already invited to another team in this language."
        : "That address is already invited; resend or revoke the invite.",
    );
    this.name = "InviteExistsError";
  }
}

export class InviteGoneError extends Error {
  constructor() {
    super("That invite was accepted or revoked already.");
    this.name = "InviteGoneError";
  }
}

export class InviteSendError extends Error {
  constructor() {
    super("The email could not be sent; try again later.");
    this.name = "InviteSendError";
  }
}

/** Sends the link; false when it could not, which rolls the write back with InviteSendError. */
export type Deliver = (invite: InviteRow, token: string) => Promise<boolean>;

export class InviteRateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InviteRateError";
  }
}

/** The address as stored and compared: trimmed, lower-cased, or null when it is not one. */
export function normalEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function inviteUrl(token: string): string {
  return `${SITE}/api/invites/open?token=${token}`;
}

/** Emails `invite`'s address its link; resolves whether the provider took it. Never rejects. */
export function emailInvite(invite: InviteRow, token: string): Promise<boolean> {
  return sendInviteEmail(invite.email, {
    inviterName: invite.invitedByName ?? "A Spoken team member",
    langName: langName(invite.lang),
    capabilities: invite.capabilities.map(capabilityLabel),
    url: inviteUrl(token),
    days: INVITE_DAYS,
  });
}

type Row = {
  id: string;
  email: string;
  lang: string;
  capabilities: string[];
  invitedBy: string;
  invitedByName: string | null;
  joinTeamId: TeamId;
  createdAt: Date;
  sentAt: Date;
  expiresAt: Date;
};

const COLUMNS = `i."id", i."email", i."lang", i."capabilities", i."invitedBy", u."name" as "invitedByName",
                 i."joinTeamId", i."createdAt", i."sentAt", i."expiresAt"`;
const OPEN = `i."acceptedAt" is null and i."revokedAt" is null`;

function toInvite(row: Row): InviteRow {
  return {
    id: row.id,
    email: row.email,
    lang: row.lang,
    capabilities: row.capabilities.filter(isCapability),
    invitedById: row.invitedBy,
    invitedByName: row.invitedByName,
    teamId: row.joinTeamId,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    expired: row.expiresAt.getTime() <= Date.now(),
  };
}

async function openRow(client: Pick<PoolClient, "query">, id: string, lock = false): Promise<InviteRow | null> {
  const { rows } = await client.query<Row>(
    `select ${COLUMNS} from "invite" i join "user" u on u."id" = i."invitedBy"
      where i."id" = $1 and ${OPEN} ${lock ? `for update of i` : ""}`,
    [id],
  );
  return rows[0] ? toInvite(rows[0]) : null;
}

export async function createInvite(args: {
  email: string;
  lang: Lang;
  capabilities: Capability[];
  invitedBy: string;
  /** The team it joins. */
  team: TeamId;
  limited: boolean;
  /** Before the commit, so an invite whose email could not be sent is not made. */
  deliver?: Deliver;
}): Promise<{ invite: InviteRow; token: string }> {
  const token = newToken();
  try {
    return await inTransaction(async (client) => {
      await actAs(client, ALL_TEAMS);
      if (args.limited) {
        // Two requests at once would each count under the limit.
        await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`invite:${args.invitedBy}`]);
        const { rows } = await client.query<{ n: number }>(
          `select count(*)::int as n from "invite" where "invitedBy" = $1 and "createdAt" > now() - interval '24 hours'`,
          [args.invitedBy],
        );
        if (rows[0].n >= INVITES_PER_DAY) {
          throw new InviteRateError(`You can send ${INVITES_PER_DAY} invites a day; try again tomorrow.`);
        }
      }
      await client.query(
        `update "invite" set "revokedAt" = now(), "revokedBy" = $3
          where "lang" = $1 and "email" = $2 and "acceptedAt" is null and "revokedAt" is null
            and "expiresAt" <= now()`,
        [args.lang, args.email, args.invitedBy],
      );
      const { rows } = await client.query<{ id: string }>(
        `insert into "invite" ("email", "lang", "capabilities", "tokenHash", "invitedBy", "expiresAt", "joinTeamId")
         values ($1, $2, $3, $4, $5, now() + make_interval(days => $6), $7)
         returning "id"`,
        [args.email, args.lang, args.capabilities, hashOf(token), args.invitedBy, INVITE_DAYS, args.team],
      );
      await recordActivity(
        {
          kind: "invite.sent",
          lang: args.lang,
          subject: rows[0].id,
          actorId: args.invitedBy,
          detail: { email: args.email, capabilities: args.capabilities },
          team: args.team,
        },
        client,
      );
      const invite = (await openRow(client, rows[0].id))!;
      if (args.deliver && !(await args.deliver(invite, token))) throw new InviteSendError();
      return { invite, token };
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new InviteExistsError(await invitedElsewhere(args.lang, args.email, args.team));
    }
    throw error;
  }
}

/** Whether the open invite of `email` in `lang` joins a team other than `team`. */
async function invitedElsewhere(lang: Lang, email: string, team: TeamId): Promise<boolean> {
  const rows = await query<{ elsewhere: boolean }>(
    `select i."joinTeamId" is distinct from $3::uuid as "elsewhere"
       from "invite" i
      where i."lang" = $1 and i."email" = $2 and ${OPEN}`,
    [lang, email, team],
  );
  return rows.some((row) => row.elsewhere);
}

/**
 * A new link, sent by `deliver` before the commit: when it cannot be sent, the old link stays
 * valid and the send count and cooldown stay untouched.
 */
export async function resendInvite(
  id: string,
  limited: boolean,
  actorId: string,
  deliver: Deliver,
): Promise<{ invite: InviteRow; token: string }> {
  const token = newToken();
  return inTransaction(async (client) => {
    await actAs(client, ALL_TEAMS);
    const { rows } = await client.query<{
      lang: string;
      email: string;
      sentAt: Date;
      sendCount: number;
      joinTeamId: TeamId;
    }>(
      `select "lang", "email", "sentAt", "sendCount", "joinTeamId" from "invite"
        where "id" = $1 and "acceptedAt" is null and "revokedAt" is null for update`,
      [id],
    );
    if (!rows[0]) throw new InviteGoneError();
    if (limited) {
      if (rows[0].sendCount >= MAX_SENDS) {
        throw new InviteRateError(`An invite can be sent ${MAX_SENDS} times; revoke it and send a new one.`);
      }
      if (Date.now() - rows[0].sentAt.getTime() < RESEND_GAP_MS) {
        throw new InviteRateError("That invite was sent a moment ago; wait ten minutes before sending it again.");
      }
    }
    await client.query(
      `update "invite" set "tokenHash" = $2, "sentAt" = now(), "sendCount" = "sendCount" + 1,
              "expiresAt" = now() + make_interval(days => $3)
        where "id" = $1`,
      [id, hashOf(token), INVITE_DAYS],
    );
    const { lang, email, joinTeamId } = rows[0];
    await recordActivity(
      {
        kind: "invite.resent",
        lang: lang as Lang,
        subject: id,
        actorId,
        detail: { email },
        team: joinTeamId,
      },
      client,
    );
    const invite = (await openRow(client, id))!;
    if (!(await deliver(invite, token))) throw new InviteSendError();
    return { invite, token };
  });
}

export async function revokeInvite(id: string, revokedBy: string): Promise<InviteRow | null> {
  return inTransaction(async (client) => {
    await actAs(client, ALL_TEAMS);
    const invite = await openRow(client, id, true);
    if (!invite) return null;
    await client.query(`update "invite" set "revokedAt" = now(), "revokedBy" = $2 where "id" = $1`, [id, revokedBy]);
    await recordActivity(
      {
        kind: "invite.revoked",
        lang: invite.lang as Lang,
        subject: id,
        actorId: revokedBy,
        detail: { email: invite.email },
        team: invite.teamId,
      },
      client,
    );
    return invite;
  });
}

/**
 * Revoke the open invite for `email` in `lang` only when the grants held after this write cover
 * every capability it names; a partial grant leaves it open. Acting as one team, only an invite
 * into that team is revoked: another team's invite is that team's to withdraw.
 */
export async function revokeOpenFor(
  client: ClientBase,
  lang: Lang,
  email: string,
  userId: string,
  granted: readonly Capability[],
  actorId: string,
): Promise<void> {
  const held = (await grantsOf(userId, client)).filter((grant) => grant.lang === lang).map((grant) => grant.capability);
  const { rows } = await client.query<{ id: string; team: TeamId }>(
    `update "invite" i set "revokedAt" = now(), "revokedBy" = $3
      where i."lang" = $1 and i."email" = $2 and ${OPEN}
        and i."capabilities" <@ $4::text[]
        and (spoken_team() is null or i."joinTeamId" = spoken_team())
      returning i."id", i."joinTeamId" as "team"`,
    [lang, email, actorId, [...new Set([...held, ...granted])]],
  );
  for (const { id, team } of rows) {
    await recordActivity(
      { kind: "invite.revoked", lang, subject: id, actorId, detail: { email }, team },
      client,
    );
  }
}

export function openInvite(id: string): Promise<InviteRow | null> {
  return openRow(db(), id);
}

/**
 * The open invites in `langs` (every language when omitted), newest first; with `team`, only
 * those that join it.
 */
export async function listInvites(langs?: string[], team?: TeamId): Promise<InviteRow[]> {
  const rows = await query<Row>(
    `select ${COLUMNS} from "invite" i join "user" u on u."id" = i."invitedBy"
      where ${OPEN} and ($1::text[] is null or i."lang" = any($1::text[]))
        and ($2::uuid is null or i."joinTeamId" = $2::uuid)
      order by i."createdAt" desc`,
    [langs ?? null, team ?? null],
  );
  return rows.map(toInvite);
}

type TokenRow = Row & { acceptedAt: Date | null; acceptedBy: string | null; revokedAt: Date | null };

/** Accepted and revoked win over expired: an invite used or withdrawn in time stays so. */
function stateOf(row: TokenRow): InviteLookup["state"] {
  if (row.acceptedAt) return "accepted";
  if (row.revokedAt) return "revoked";
  return row.expiresAt.getTime() <= Date.now() ? "expired" : "pending";
}

async function byToken(token: string): Promise<TokenRow | null> {
  const rows = await query<TokenRow>(
    `select ${COLUMNS}, i."acceptedAt", i."acceptedBy", i."revokedAt"
       from "invite" i join "user" u on u."id" = i."invitedBy" where i."tokenHash" = $1`,
    [hashOf(token)],
  );
  return rows[0] ?? null;
}

export async function lookupInvite(token: string): Promise<InviteLookup | null> {
  const row = await byToken(token);
  if (!row) return null;
  return { ...toInvite(row), acceptedBy: row.acceptedBy, state: stateOf(row) };
}

export type AcceptOutcome =
  | { ok: true; lang: string; capabilities: Capability[] }
  | {
      ok: false;
      reason:
        | "unknown"
        | "changed"
        | "expired"
        | "revoked"
        | "accepted"
        | "wrong-email"
        | "inviter-cannot-grant"
        | "other-team";
      email?: string;
      lang?: string;
      inviterName?: string | null;
      capability?: Capability;
    };

class NotClaimed extends Error {}

/**
 * Give `user` what the invite names, as the inviter, once. The inviter is checked again here
 * with `canGrant`, all or none: if they may no longer give every capability, or have left the
 * invite's team and are no site owner, nothing is given and the invite stays pending. The invite is claimed in the same transaction as the grants,
 * so two presses give them once. The grants go into the invite's team; somebody who works on the
 * language in another team is refused, and the invite stays pending. `shownId` is the invite the page showed: a link opened later
 * in another tab replaces the token, and pressing Accept here must not accept that one.
 */
export async function acceptInvite(
  token: string,
  user: { id: string; email: string },
  shownId?: string,
): Promise<AcceptOutcome> {
  const row = await byToken(token);
  if (!row) return { ok: false, reason: "unknown" };
  if (shownId !== undefined && row.id !== shownId) return { ok: false, reason: "changed" };
  const invite = toInvite(row);
  const state = stateOf(row);
  if (state !== "pending") return { ok: false, reason: state };
  if (normalEmail(user.email) !== invite.email) return { ok: false, reason: "wrong-email", email: invite.email };
  // Before the inviter's grants, which a team being deleted no longer gives (SPTD1, migration 0124).
  await query(`select team_check_not_deleting($1)`, [invite.teamId]);

  const { lang, capabilities } = invite;
  const inviterName = invite.invitedByName;
  const viewer = await viewerById(invite.invitedById);
  const game = await gameOfTeam(invite.teamId);
  const teamKind = await teamKindOf(invite.teamId);
  const refused = (await knownLang(lang))
    ? await refusedGrant(viewer, capabilities, lang, { teamKind, teamGame: game, textGame: game })
    : capabilities[0];
  if (refused) return { ok: false, reason: "inviter-cannot-grant", inviterName, capability: refused };

  // `text` joins no team, so only the team capabilities can meet another team.
  const team = invite.teamId;
  const joins = capabilities.some((capability) => capability !== "text");
  // An admin who has left the invite's team grants into it no more; a site owner grants into any.
  // `text` needs only a team of the same game, whose text it is.
  if (!isAdmin(viewer?.role)) {
    const now = await teamIn(invite.invitedById, lang);
    const sameGame = now !== null && (await gameOfTeam(now)) === game;
    const lost = capabilities.find((one) => (one === "text" ? !sameGame : now !== team));
    if (lost) return { ok: false, reason: "inviter-cannot-grant", inviterName, capability: lost };
  }
  const theirs = joins ? await teamIn(user.id, lang) : null;
  if (theirs && theirs !== team) return { ok: false, reason: "other-team", lang };

  const claim = async (client: ClientBase) => {
    // By token as well, so a resend between the lookup and here kills the old link.
    const { rowCount } = await client.query(
      `update "invite" set "acceptedAt" = now(), "acceptedBy" = $2
        where "id" = $1 and "tokenHash" = $3 and "acceptedAt" is null and "revokedAt" is null and "expiresAt" > now()`,
      [invite.id, user.id, hashOf(token)],
    );
    if (!rowCount) throw new NotClaimed();
    await recordActivity(
      {
        kind: "invite.accepted",
        lang: lang as Lang,
        subject: invite.id,
        actorId: user.id,
        detail: { email: invite.email, capabilities },
        // A text-only grant runs as whichever team the person acts as, and is logged there.
        team: joins ? team : undefined,
      },
      client,
    );
  };
  try {
    await addGrants(user.id, lang, capabilities, invite.invitedById, { team, within: claim });
  } catch (error) {
    // Granted in the other team between the check above and here.
    if (error instanceof OtherTeamError) return { ok: false, reason: "other-team", lang };
    if (!(error instanceof NotClaimed)) throw error;
    // Somebody else's press, a revoke or the clock got there first: say which.
    const now = await byToken(token);
    const state = now && stateOf(now);
    return { ok: false, reason: state && state !== "pending" ? state : "unknown" };
  }
  return { ok: true, lang, capabilities };
}
