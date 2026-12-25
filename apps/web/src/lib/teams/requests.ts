/**
 * A user's request for a team in a language, and a site admin's answer to it. A request is its own
 * row: until it is approved no language, team or grant exists for it (SELF-SERVE-TEAMS.md).
 * Approval runs `foundTeam` in the same transaction that closes the request; the log and the
 * emails follow the commit.
 */
import "server-only";

import type { PoolClient } from "pg";

import { recordActivity } from "@/lib/activity/store";
import { db, inTransaction, query } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { isOtherTeam } from "@/lib/grants/store";
import { DEFAULT_GAME, GAME_LABELS, type Game } from "@/lib/game";
import { langName, localeHref, type Lang } from "@/lib/lang";
import { adminEmails, SITE } from "@/lib/site";
import { isUuid } from "@/lib/uuid";

import { TeamError } from "./admin";
import { requestLangName as nameOf } from "./branch-text";
import { afterFounded, foundTeam, languageBranch, memberRefusal, type Branch, type Settings } from "./found";
import { teamPlace, type TeamId } from "./store";

export type RequestState = "pending" | "approved" | "rejected" | "withdrawn";

export type TeamRequest = {
  id: string;
  userId: string;
  email: string;
  lang: string;
  langName: string | null;
  langNative: string | null;
  teamName: string;
  game: Game;
  note: string | null;
  state: RequestState;
  reason: string | null;
  approvedTeamId: TeamId | null;
  createdAt: string;
  decidedAt: string | null;
  /** Computed live for a pending request, null once it is decided. */
  branch: Branch | null;
};

export type NewRequest = {
  lang: string;
  language: { name: string; native: string } | null;
  teamName: string;
  /** Classic when absent. */
  game?: Game;
  note: string | null;
};

const COLUMNS = `r."id", r."userId", u."email", r."lang", r."langName", r."langNative", r."teamName", r."game", r."note",
                 r."state", r."reason", r."approvedTeamId", r."createdAt", r."decidedAt"`;
const FROM = `"team_request" r join "user" u on u."id" = r."userId"`;

type Row = Omit<TeamRequest, "branch" | "createdAt" | "decidedAt"> & { createdAt: Date; decidedAt: Date | null };
type Reader = Pick<PoolClient, "query">;

/** Timestamps as ISO in UTC: Postgres' own text form is not one every browser parses. */
function toRequest(row: Row, branch: Branch | null): TeamRequest {
  return { ...row, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null, branch };
}

async function withBranch(row: Row): Promise<TeamRequest> {
  return toRequest(row, row.state === "pending" ? await languageBranch(row.lang) : null);
}

async function read(id: string, client?: Reader): Promise<Row | null> {
  const { rows } = await (client ?? db()).query<Row>(`select ${COLUMNS} from ${FROM} where r."id" = $1`, [id]);
  return rows[0] ?? null;
}

export async function createRequest(userId: string, input: NewRequest): Promise<TeamRequest> {
  const refusal = await memberRefusal(userId, input.lang);
  if (refusal) throw refusal;
  let id: string;
  try {
    const rows = await query<{ id: string }>(
      `insert into "team_request" ("userId", "lang", "langName", "langNative", "teamName", "note", "game")
       values ($1, $2, $3, $4, $5, $6, $7) returning "id"`,
      [userId, input.lang, input.language?.name ?? null, input.language?.native ?? null, input.teamName, input.note, input.game ?? DEFAULT_GAME],
    );
    id = rows[0].id;
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new TeamError(`You already asked for a team in ${input.language?.name ?? langName(input.lang)}.`, 409);
    }
    throw error;
  }
  const request = await withBranch((await read(id))!);
  await recordActivity({
    kind: "request.made",
    lang: null,
    actorId: userId,
    subject: id,
    detail: { requestId: id, lang: input.lang, teamName: input.teamName, newLanguage: request.branch === "new-language" },
  });
  const language = nameOf(request);
  const text = [
    `${request.email} asked for a ${GAME_LABELS[request.game]} team called ${request.teamName} in ${language} (${request.lang}).`,
    ...(request.note ? ["", `Their note: ${request.note}`] : []),
    "",
    `Review it here: ${SITE}/back/teams`,
  ].join("\n");
  // The request is saved by now: a failed lookup costs the admins their email, not the requester the request.
  const addresses = await adminEmails().catch((error: unknown) => {
    console.error("team request: admin email lookup failed", error);
    return [];
  });
  for (const address of addresses) sendEmail(address, `Team request: ${request.teamName} (${language})`, text);
  return request;
}

/** Newest first. */
export async function listRequests(filter: { userId?: string; state?: RequestState }): Promise<TeamRequest[]> {
  const rows = await query<Row>(
    `select ${COLUMNS} from ${FROM}
      where ($1::text is null or r."userId" = $1) and ($2::text is null or r."state" = $2)
      order by r."createdAt" desc, r."id"`,
    [filter.userId ?? null, filter.state ?? null],
  );
  // One branch per language, however many requests name it.
  const branches = new Map<string, Promise<Branch>>();
  const branchOf = (lang: string) => {
    let branch = branches.get(lang);
    if (!branch) branches.set(lang, (branch = languageBranch(lang)));
    return branch;
  };
  return Promise.all(
    rows.map(async (row) => toRequest(row, row.state === "pending" ? await branchOf(row.lang) : null)),
  );
}

export async function withdrawRequest(id: string, userId: string): Promise<TeamRequest> {
  const none = new TeamError("No such request.", 404);
  if (!isUuid(id)) throw none;
  const done = await query<{ id: string }>(
    `update "team_request" set "state" = 'withdrawn', "decidedAt" = now()
      where "id" = $1 and "userId" = $2 and "state" = 'pending' returning "id"`,
    [id, userId],
  );
  if (!done.length) {
    const row = await read(id);
    if (!row || row.userId !== userId) throw none;
    throw new TeamError(`This request was already ${row.state}.`, 409);
  }
  const request = await withBranch((await read(id))!);
  await recordActivity({
    kind: "request.withdrawn",
    lang: null,
    actorId: userId,
    subject: id,
    detail: { requestId: id, lang: request.lang },
  });
  return request;
}

/** The request row locked and known to be pending, or the refusal. */
async function lockPending(client: PoolClient, id: string): Promise<Row> {
  if (!isUuid(id)) throw new TeamError("No such request.", 404);
  await client.query(`select 1 from "team_request" where "id" = $1 for update`, [id]);
  const row = await read(id, client);
  if (!row) throw new TeamError("No such request.", 404);
  if (row.state !== "pending") throw new TeamError(`This request was already ${row.state}.`, 409);
  return row;
}

/**
 * `options.settings` is what a team joining a language with a team starts from, and
 * `options.source` the team a copy starts from; otherwise ignored.
 */
export async function approveRequest(
  id: string,
  actorId: string,
  options: { settings?: Settings; source?: TeamId } = {},
): Promise<TeamRequest> {
  const { row, founded } = await inTransaction(async (client) => {
    const row = await lockPending(client, id);
    const language = row.langName !== null && row.langNative !== null ? { name: row.langName, native: row.langNative } : null;
    const founded = await foundTeam(
      client,
      {
        lang: row.lang,
        language,
        team: { slug: null, name: row.teamName },
        adminId: row.userId,
        settings: options.settings,
        source: options.source,
        // Its releases wait for a site owner's review.
        official: false,
        game: row.game,
      },
      actorId,
    );
    await client.query(
      `update "team_request"
          set "state" = 'approved', "approvedTeamId" = $2, "decidedAt" = now(), "decidedBy" = $3
        where "id" = $1`,
      [id, founded.teamId, actorId],
    );
    return { row, founded };
  }).catch(async (error: unknown) => {
    // 23P01: a grant elsewhere put the requester in a team of the language after foundTeam
    // checked, and the commit refused the second membership.
    if (!isOtherTeam(error)) throw error;
    const request = await read(id);
    throw (request && (await memberRefusal(request.userId, request.lang))) ?? error;
  });
  // The approval is committed; none of these throws, so none can fail the response.
  await afterFounded(founded, actorId);
  await recordActivity({
    kind: "request.approved",
    lang: null,
    actorId,
    subject: id,
    detail: { requestId: id, lang: row.lang, slug: founded.slug, branch: founded.branch },
  });
  sendEmail(
    row.email,
    `Your team for ${nameOf(row)} is approved`,
    [
      `Your request for the team ${row.teamName} in ${nameOf(row)} was approved. You are its admin.`,
      "",
      `Start here: ${SITE}${localeHref(await teamPlace(row.lang as Lang, founded.teamId), "/admin")}`,
    ].join("\n"),
  );
  return withBranch((await read(id))!);
}

export async function rejectRequest(id: string, actorId: string, reason: string | null): Promise<TeamRequest> {
  const row = await inTransaction(async (client) => {
    const locked = await lockPending(client, id);
    await client.query(
      `update "team_request" set "state" = 'rejected', "reason" = $2, "decidedAt" = now(), "decidedBy" = $3 where "id" = $1`,
      [id, reason, actorId],
    );
    return locked;
  });
  await recordActivity({
    kind: "request.rejected",
    lang: null,
    actorId,
    subject: id,
    detail: { requestId: id, lang: row.lang, ...(reason ? { reason } : {}) },
  });
  sendEmail(
    row.email,
    `Your team request for ${nameOf(row)}`,
    [
      `Your request for the team ${row.teamName} in ${nameOf(row)} was not approved.`,
      ...(reason ? ["", `Reason: ${reason}`] : []),
      "",
      `Your requests: ${SITE}/request-team`,
    ].join("\n"),
  );
  return withBranch((await read(id))!);
}
