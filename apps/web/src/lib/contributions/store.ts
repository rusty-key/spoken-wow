/**
 * The only module that knows the contribution table's column names, as lib/reports/store.ts is
 * for reports.
 *
 * The insert is an upsert on "dedup", which is where "count" comes from: the same text from a
 * fourth player is not a fourth row to read, it is the number that says read this one first.
 *
 * countRecentContributions counts in Postgres for the reason its report-side twin gives -- a
 * limit held in process memory is a limit that resets at the moment a flood would get through.
 * It is a separate count from the reports one: a person filing ten reports and pasting ten
 * envelopes has done two different things, and neither should silence the other.
 */
import { recordActivity } from "@/lib/activity/store";
import { db } from "@/lib/db";
import { GAMES, type Game } from "@/lib/game";
import { isLang } from "@/lib/lang";
import { recordNpcClients } from "@/lib/npc/clients";
import type { NpcKind, NpcRowKind } from "@/lib/npc/npc";
import { tableOf } from "@/lib/tables";

import type { BookOwner } from "./book-match";
import type { ContributionStatus, Submission } from "./contributions";
import type { EnvelopeSource } from "./envelope";
import type { Identity } from "./intake";
import { pageNotes } from "./notes";
import { DEFAULT_SORT, type ContributionSort, type SortColumn } from "./query";

/** Exported for accept.ts, whose row lock reads the same shape inside its own transaction. */
export const CONTRIBUTION_COLUMNS = `"id", "source", "key", "locale", "build", "otherBuilds", "text", "meta", "raw", "count",
                 "status", "body", "name", "email", "userId", "createdAt"::text,
                 "updatedAt"::text, "resolvedBy", "npcKind", "npcId", "npcName", "pageId",
                 "matchLineId", "matchBookId", "matchPageNumber", "matchNewBook",
                 "matchOwnerKind", "matchOwnerId", "rejectReason"`;
const COLUMNS = CONTRIBUTION_COLUMNS;

export type Contribution = {
  id: number;
  source: EnvelopeSource;
  key: string;
  locale: string;
  /** The first sender's. */
  build: string;
  /** Later senders', where they differ (migration 0182). */
  otherBuilds: string[];
  text: string | null;
  meta: Record<string, string>;
  raw: string;
  count: number;
  status: ContributionStatus;
  body: string | null;
  name: string | null;
  email: string | null;
  userId: string | null;
  createdAt: string;
  updatedAt: string;
  resolvedBy: string | null;
  /** The kind a moderator chose for a kind-less envelope's NPC (migrations 0033, 0073); null otherwise. */
  npcKind: NpcRowKind | null;
  /** The NPC a moderator named for an envelope that named none (migration 0048); null otherwise. */
  npcId: number | null;
  npcName: string | null;
  /** The English page a moderator matched a readables contribution to (migration 0059); null until then. */
  pageId: number | null;
  /**
   * A moderator's answer to "which page is this?" (migration 0074): a page, a place in a book, or a
   * new book. On a greeting, `matchLineId` is the English line it translates.
   */
  matchLineId: string | null;
  matchBookId: string | null;
  matchPageNumber: number | null;
  matchNewBook: boolean;
  /** The item or object that opens the new book, where the moderator said (migration 0185). */
  matchOwnerKind: BookOwner["kind"] | null;
  matchOwnerId: number | null;
  /** Why a reviewer rejected the row (migration 0117); null when it is not rejected or no reason was given. */
  rejectReason: string | null;
};

/**
 * The fields observedFrom reads, off a stored row: `meta` as the client sent it, plus the things
 * kept in columns of their own -- `build` (split out at intake), and a moderator-chosen `kind`
 * and NPC, which only ever fill in for an envelope that carried none.
 */
export function observationMeta(
  row: Pick<Contribution, "meta" | "build" | "npcKind" | "npcId" | "npcName">,
): Record<string, string> {
  const meta: Record<string, string> = { ...row.meta, build: row.build };
  if (!meta.kind && row.npcKind) meta.kind = row.npcKind;
  // In observedFrom's own "<id> <name>" shape, so nothing downstream knows where it came from.
  if (!meta.npc && row.npcId !== null && row.npcName) meta.npc = `${row.npcId} ${row.npcName}`;
  return meta;
}

const observed = (row: Contribution) =>
  [row.build, ...row.otherBuilds].map((build) => ({ meta: observationMeta(row), build }));

/** Never throws: the NPC is on the contribution by now, and an error would read as a refusal. */
async function recordNamedNpcs(game: Game, named: Pick<Submission, "meta" | "build">[]): Promise<void> {
  try {
    await recordNpcClients(game, named);
  } catch (error) {
    console.error("recording the clients of named NPCs failed", error);
  }
}

/**
 * Record which NPC speaks a quest contribution whose envelope named none. A no-op, returning
 * null, for a row whose envelope already named one -- the client's own observation stands -- and
 * for a places or readables row, which never has an NPC to name. Returns the updated row.
 *
 * `by` is who answered, for the activity log: the row keeps the answer but not whose it was.
 */
export async function setContributionNpc(
  game: Game,
  id: number,
  npc: { npcKind: NpcRowKind; npcId: number; npcName: string },
  by: string | null,
): Promise<Contribution | null> {
  const { rows } = await db().query<Contribution>(
    `update ${tableOf(game, "contribution")}
        set "npcKind" = case when coalesce("meta"->>'kind', '') = '' then $2 else "npcKind" end,
            "npcId" = $3, "npcName" = $4, "updatedAt" = now()
      where "id" = $1 and "source" = 'quests' and coalesce("meta"->>'npc', '') = ''
      returning ${COLUMNS}`,
    [id, npc.npcKind, npc.npcId, npc.npcName],
  );
  const row = rows[0];
  if (!row) return null;
  await recordNamedNpcs(game, observed(row));
  // The kind as stored, not as asked: the update keeps an envelope's own kind over the answer's.
  await recordActivity({
    kind: "contribution.edited",
    lang: isLang(row.locale) ? row.locale : null,
    source: row.source,
    subject: String(id),
    actorId: by,
    detail: { field: "npc", value: { npcKind: row.npcKind, npcId: row.npcId, npcName: row.npcName } },
  });
  return row;
}

export type BookAnswer = { lineId: string } | { bookId: string; pageNumber: number } | { newBook: true; owner?: BookOwner } | null;

/**
 * Record which page a readables contribution is, or clear the answer with null. A no-op, returning
 * null, for a row that is not readables or whose page accept has already written -- that is one-way
 * (accept.ts). The page or book is the caller's to check exists. Returns the updated row.
 *
 * `by` is who answered, for the activity log, as for setContributionNpc.
 */
export async function setContributionMatch(game: Game, id: number, answer: BookAnswer, by: string | null): Promise<Contribution | null> {
  const lineId = answer && "lineId" in answer ? answer.lineId : null;
  const bookId = answer && "bookId" in answer ? answer.bookId : null;
  const pageNumber = answer && "pageNumber" in answer ? answer.pageNumber : null;
  const newBook = answer !== null && "newBook" in answer;
  const owner = (answer && "owner" in answer && answer.owner) || null;
  const { rows } = await db().query<Contribution>(
    `update ${tableOf(game, "contribution")}
        set "matchLineId" = $2, "matchBookId" = $3, "matchPageNumber" = $4, "matchNewBook" = $5,
            "matchOwnerKind" = $7, "matchOwnerId" = $8,
            "updatedAt" = now()
      where "id" = $1 and "source" = 'readables'
        and not exists (select 1 from ${tableOf(game, "book_line")} b where b."note" = any($6::text[]))
      returning ${COLUMNS}`,
    [id, lineId, bookId, pageNumber, newBook, pageNotes(id), owner?.kind ?? null, owner?.id ?? null],
  );
  const row = rows[0];
  if (!row) return null;
  await recordActivity({
    kind: "contribution.edited",
    lang: isLang(row.locale) ? row.locale : null,
    source: row.source,
    subject: String(id),
    actorId: by,
    detail: { field: "match", value: answer },
  });
  return row;
}

/**
 * Record which English line a greeting translates, or clear the answer with null. A no-op, returning
 * null, for a row already decided: what its accept wrote is not moved by a later pick. The caller
 * checks that the row can carry the line.
 */
export async function setContributionEnglishLine(
  game: Game,
  id: number,
  lineId: string | null,
  by: string | null,
): Promise<Contribution | null> {
  const { rows } = await db().query<Contribution>(
    `update ${tableOf(game, "contribution")} set "matchLineId" = $2, "updatedAt" = now()
      where "id" = $1 and "source" = 'quests' and "status" = 'new'
      returning ${COLUMNS}`,
    [id, lineId],
  );
  const row = rows[0];
  if (!row) return null;
  await recordActivity({
    kind: "contribution.edited",
    lang: isLang(row.locale) ? row.locale : null,
    source: row.source,
    subject: String(id),
    actorId: by,
    detail: { field: "match", value: lineId === null ? null : { lineId } },
  });
  return row;
}

export async function contributionById(game: Game, id: number): Promise<Contribution | null> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")} where "id" = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Record which kind a kind-less contribution's NPC is. A no-op, returning false, for a row whose
 * envelope already carried a kind: that is the client's own observation and is not overridden.
 *
 * `by` is who answered, for the activity log, as for setContributionNpc.
 */
export async function setContributionNpcKind(
  game: Game,
  id: number,
  npcKind: NpcKind,
  by: string | null,
): Promise<boolean> {
  const { rows } = await db().query<Contribution>(
    `update ${tableOf(game, "contribution")} set "npcKind" = $2, "updatedAt" = now()
     where "id" = $1 and coalesce("meta"->>'kind', '') = ''
     returning ${COLUMNS}`,
    [id, npcKind],
  );
  const row = rows[0];
  if (!row) return false;
  await recordNamedNpcs(game, observed(row));
  await recordActivity({
    kind: "contribution.edited",
    lang: isLang(row.locale) ? row.locale : null,
    source: row.source,
    subject: String(id),
    actorId: by,
    detail: { field: "npcKind", value: npcKind },
  });
  return true;
}

/**
 * The same line sent again, now naming its speaker, fills in the speaker the first copy lacked.
 *
 * The triage key is quest and moment, not NPC, so an envelope from an addon that could not see
 * the NPC and a later one that could hash to the same "dedup" -- and without this the second is
 * only a count, its NPC dropped on the floor. Only ever fills: a row whose envelope already
 * named an NPC keeps it, the client's own observation standing as it does in
 * setContributionNpc. `meta || excluded.meta` rather than a replace, so nothing the first copy
 * carried is lost; the text is the same by construction (it is in the hash).
 *
 * Written against an `excluded`-shaped source so the upsert below and fillContributionNpcs share
 * one rule; the latter aliases its unnested parameters as `excluded`.
 */
const FILL_NPC_WHEN = `coalesce("contribution"."meta"->>'npc', '') = ''
             and coalesce(excluded."meta"->>'npc', '') <> ''`;
const fillSet = (when: string) => `"meta" = case when ${when}
                        then "contribution"."meta" || excluded."meta"
                        else "contribution"."meta" end,
           "raw" = case when ${when} then excluded."raw" else "contribution"."raw" end`;

/**
 * The same for what opened a waiting readables page, which older addons do not name. Only from the
 * same title and page number, as two books can hold a page with the same words.
 */
const FILL_OPENER_WHEN = `"contribution"."source" = 'readables' and "contribution"."status" = 'new'
             and coalesce("contribution"."meta"->>'book', '') = coalesce(excluded."meta"->>'book', '')
             and coalesce("contribution"."meta"->>'number', '') = coalesce(excluded."meta"->>'number', '')
             and coalesce("contribution"."meta"->>'item', "contribution"."meta"->>'object', '') = ''
             and coalesce(excluded."meta"->>'item', excluded."meta"->>'object', '') <> ''`;

/**
 * Fill in the speaker of already-stored lines from resends that name one, without counting a
 * resend as another player: what scripts/backfill-contribution-npcs.mts does with a file a
 * contributor re-gathered after an addon update. One statement for the lot, since the script
 * may run over a tunnel where a round trip per line is minutes. Returns the dedups it changed.
 */
export async function fillContributionNpcs(
  game: Game,
  inputs: Pick<Submission, "dedup" | "meta" | "raw" | "build">[],
): Promise<string[]> {
  if (inputs.length === 0) return [];
  const { rows } = await db().query<{ dedup: string }>(
    `update ${tableOf(game, "contribution")}
        set ${fillSet(FILL_NPC_WHEN)}, "updatedAt" = now()
       from unnest($1::text[], $2::jsonb[], $3::text[]) as excluded ("dedup", "meta", "raw")
      where "contribution"."dedup" = excluded."dedup" and ${FILL_NPC_WHEN}
      returning "contribution"."dedup"`,
    [
      inputs.map((input) => input.dedup),
      inputs.map((input) => JSON.stringify(input.meta)),
      inputs.map((input) => input.raw),
    ],
  );
  const changed = new Set(rows.map((row) => row.dedup));
  await recordNamedNpcs(game, inputs.filter((input) => changed.has(input.dedup)));
  return [...changed];
}

export async function createContribution(game: Game, input: Submission & Identity): Promise<void> {
  await createContributions(game, [input], input);
}

/**
 * One statement per occurrence of a dedup, because an upsert may not touch the same row twice.
 * A later copy still bumps the count or fills the NPC as a separate paste would. Sorted because
 * two players' files hold the same lines in different orders, and would deadlock on their rows.
 */
function roundsByDedup(submissions: readonly Submission[]): Submission[][] {
  const seen = new Map<string, number>();
  const rounds: Submission[][] = [];
  for (const submission of submissions) {
    const round = seen.get(submission.dedup) ?? 0;
    seen.set(submission.dedup, round + 1);
    (rounds[round] ??= []).push(submission);
  }
  return rounds.map((round) => round.sort((a, b) => (a.dedup < b.dedup ? -1 : 1)));
}

/** The resend's build, once each. Intake is public, so only one shaped like a client's is kept. */
const ADD_BUILD = `case when excluded."build" ~ '^\\d{1,2}(\\.\\d{1,3}){2}/(\\d{1,10}|\\?)$'
                               -- The import says Forever whatever page it read.
                               and coalesce(excluded."meta"->>'from', '') <> 'wowhead'
                               and excluded."build" <> all("contribution"."otherBuilds" || "contribution"."build")
                              then "contribution"."otherBuilds" || excluded."build"
                              else "contribution"."otherBuilds" end`;

/** A commit per line is most of what a full file costs on the droplet's disk. */
export async function createContributions(game: Game, submissions: readonly Submission[], sender: Identity): Promise<void> {
  for (const round of roundsByDedup(submissions)) {
    // A copy from somebody signed in or named is recorded beside the count.
    await db().query(
      `with "stored" as (
         insert into ${tableOf(game, "contribution")}
           ("source", "key", "locale", "build", "text", "meta", "raw", "dedup",
            "body", "name", "email", "userId", "ip")
         select i."source", i."key", i."locale", i."build", i."text", i."meta"::jsonb, i."raw", i."dedup",
                $9::text, $10::text, $11::text, $12::text, $13::text
           from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
                as i ("source", "key", "locale", "build", "text", "meta", "raw", "dedup")
         on conflict ("dedup") do update
           set "count" = "contribution"."count" + 1,
               "otherBuilds" = ${ADD_BUILD},
               ${fillSet(`(${FILL_NPC_WHEN}) or (${FILL_OPENER_WHEN})`)},
               "updatedAt" = now()
         returning "id"
       )
       insert into ${tableOf(game, "contribution_sender")} ("contributionId", "userId", "name")
       select "id", $12::text, $10::text from "stored"
        where $12::text is not null or $10::text is not null`,
      [
        round.map((submission) => submission.source),
        round.map((submission) => submission.key),
        round.map((submission) => submission.locale),
        round.map((submission) => submission.build),
        round.map((submission) => submission.text),
        round.map((submission) => JSON.stringify(submission.meta)),
        round.map((submission) => submission.raw),
        round.map((submission) => submission.dedup),
        sender.body,
        sender.name,
        sender.email,
        sender.userId,
        sender.ip,
      ],
    );
  }
}

/**
 * New text for rows still waiting on triage, in one statement: a moderator's edit, or a class
 * word put back (class-words.ts). `raw` keeps the paste as sent. The dedup changes only where
 * one is given and no other row holds it; otherwise another copy of the paste as sent still
 * counts on the row. Answers the rows it changed, with the text each had before.
 */
export async function rewriteWaitingTexts(
  game: Game,
  texts: readonly { id: number; text: string; dedup?: string }[],
): Promise<(Pick<Contribution, "id" | "source" | "locale" | "text"> & { previous: string | null })[]> {
  if (texts.length === 0) return [];
  // One new dedup per value, or the statement would write it to two rows.
  const claimed = new Set<string>();
  const dedups = texts.map(({ dedup }) => {
    if (!dedup || claimed.has(dedup)) return null;
    claimed.add(dedup);
    return dedup;
  });
  const { rows } = await db().query<Pick<Contribution, "id" | "source" | "locale" | "text"> & { previous: string | null }>(
    `with "old" as (select "id", "text" from ${tableOf(game, "contribution")} where "id" = any($1::int[]) for update)
     update ${tableOf(game, "contribution")} c
        set "text" = v."text", "updatedAt" = now(),
            "dedup" = case when v."dedup" is not null
                            and not exists (select 1 from ${tableOf(game, "contribution")} o where o."dedup" = v."dedup")
                           then v."dedup" else c."dedup" end
       from unnest($1::int[], $2::text[], $3::text[]) as v ("id", "text", "dedup"), "old"
      where c."id" = v."id" and "old"."id" = c."id" and c."status" = 'new' and c."text" is distinct from v."text"
      returning c."id", c."source", c."locale", c."text", "old"."text" as "previous"`,
    [texts.map((each) => each.id), texts.map((each) => each.text), dedups],
  );
  return rows;
}

/** Signed-in senders appear under their account's name. Never an email. */
export async function contributionSenders(
  game: Game,
  id: number,
): Promise<{ senders: { name: string; count: number }[]; anonymous: number } | null> {
  const { rows: found } = await db().query<{ count: number }>(
    `select "count" from ${tableOf(game, "contribution")} where "id" = $1`,
    [id],
  );
  if (found.length === 0) return null;
  const { rows } = await db().query<{ name: string; count: number }>(
    `select coalesce(u."name", s."name", 'deleted account') as "name", count(*)::int as "count"
       from ${tableOf(game, "contribution_sender")} s
       left join "user" u on u."id" = s."userId"
      where s."contributionId" = $1
      group by s."userId", coalesce(u."name", s."name", 'deleted account')
      order by count(*) desc, min(s."createdAt")`,
    [id],
  );
  const named = rows.reduce((sum, row) => sum + row.count, 0);
  return { senders: rows, anonymous: Math.max(0, found[0].count - named) };
}

export async function recordContributionHit(ip: string | null, installId: string | null = null): Promise<void> {
  await db().query(`insert into "contribution_hit" ("ip", "installId") values ($1, $2)`, [ip, installId]);
}

/** The manager's uploads from one install, counted as countRecentContributions counts an IP's. */
export async function countRecentInstallUploads(installId: string, withinMs: number): Promise<number> {
  return countRecentHits(`"installId"`, installId, withinMs);
}

export async function countRecentContributions(ip: string, withinMs: number): Promise<number> {
  // Counts hits, not rows: the upsert above collapses identical text, and a person who pasted
  // the same envelope ten times has still pasted ten times.
  return countRecentHits(`"ip"`, ip, withinMs);
}

/** The column is one of two literals, never the caller's string. */
async function countRecentHits(
  column: `"ip"` | `"installId"`,
  value: string,
  withinMs: number,
): Promise<number> {
  const { rows } = await db().query<{ count: string }>(
    `select count(*)::text as count
       from "contribution_hit"
      where ${column} = $1
        and "createdAt" > now() - ($2::bigint * interval '1 millisecond')`,
    [value, withinMs],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Each sortable column's own name, spelled out rather than interpolated from the caller's string. */
const SORT_EXPRESSIONS: Record<SortColumn, string> = {
  filed: `"createdAt"`,
  count: `"count"`,
};

/** Ties fall back to most sent, then newest, then id -- the default order, made total so a page cut is stable. */
function orderBy(sort: ContributionSort): string {
  const direction = sort.direction === "asc" ? "asc" : "desc";
  return `${SORT_EXPRESSIONS[sort.column]} ${direction}, "count" desc, "createdAt" desc, "id" desc`;
}

/**
 * `locale`, when given, is one language's: the contributions page lists the ones sent in
 * the language it is shown in, since accepting one writes that language's text.
 */
export async function listContributions(
  game: Game,
  status: ContributionStatus | "all",
  locale?: string,
  sort: ContributionSort = DEFAULT_SORT,
  source?: EnvelopeSource,
): Promise<Contribution[]> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")}
      where ($1 = 'all' or "status" = $1) and ($2::text is null or "locale" = $2)
        and ($3::text is null or "source" = $3)
      order by ${orderBy(sort)}`,
    [status, locale ?? null, source ?? null],
  );
  return rows;
}

/** One language's rows in id order, after `after`: a cursor new rows never shift. */
export async function contributionPage(
  game: Game,
  locale: string,
  { status, source, after, limit }: { status: ContributionStatus | null; source: EnvelopeSource | null; after: number; limit: number },
): Promise<Contribution[]> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")}
      where "locale" = $1 and "id" > $2::bigint and ($3::text is null or "status" = $3) and ($4::text is null or "source" = $4)
      order by "id" limit $5`,
    [locale, after, status, source, limit],
  );
  return rows;
}

export async function contributionsIn(game: Game, locale: string, ids: readonly number[]): Promise<Contribution[]> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")} where "locale" = $1 and "id" = any($2::bigint[])`,
    [locale, ids],
  );
  return rows;
}

export async function setContributionStatus(
  game: Game,
  id: number,
  status: ContributionStatus,
  userId: string,
): Promise<Contribution | null> {
  const { rows } = await db().query<Contribution>(
    `update ${tableOf(game, "contribution")}
        set "status" = $2, "resolvedBy" = $3, "updatedAt" = now()
      where "id" = $1
      returning ${COLUMNS}`,
    [id, status, userId],
  );
  return rows[0] ?? null;
}

export async function acceptedContributions(game: Game): Promise<Contribution[]> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")}
      where "status" = 'accepted'
      order by "source", "key"`,
  );
  return rows;
}

/** The readables rows among `ids`, whole. */
export async function readablesContributions(game: Game, ids: readonly number[]): Promise<Contribution[]> {
  const { rows } = await db().query<Contribution>(
    `select ${COLUMNS} from ${tableOf(game, "contribution")} where "id" = any($1::int[]) and "source" = 'readables'`,
    [ids],
  );
  return rows;
}

/**
 * The language a contribution was sent in -- the pack the player was using -- or null for
 * one that does not exist. Asked before resolving it, since who may resolve it is whoever
 * may edit that language.
 */
/** The row a submission was stored as (createContribution's upsert), or null before it is. */
export async function contributionByDedup(game: Game, dedup: string): Promise<{ id: number; status: ContributionStatus } | null> {
  const { rows } = await db().query<{ id: number; status: ContributionStatus }>(
    `select "id", "status" from ${tableOf(game, "contribution")} where "dedup" = $1`,
    [dedup],
  );
  return rows[0] ?? null;
}

export type ContributionPlace = { game: Game; locale: string };

/** Each of `ids`' game and locale. An id is in one game only, and one that is in none is left out. */
export async function contributionPlaces(ids: readonly number[]): Promise<Map<number, ContributionPlace>> {
  const { rows } = await db().query<ContributionPlace & { id: number }>(
    GAMES.map((game) => `select '${game}' as "game", "id", "locale" from ${tableOf(game, "contribution")} where "id" = any($1::int[])`)
      .join(" union all "),
    [ids],
  );
  return new Map(rows.map(({ id, ...place }) => [id, place]));
}

export async function contributionPlace(id: number): Promise<ContributionPlace | null> {
  return (await contributionPlaces([id])).get(id) ?? null;
}

/** The longest reason a reject may carry (migration 0117's check). */
export const REJECT_REASON_MAX = 200;

/** Each copy costs a pattern match on every render, and a gossip key holds a whole NPC's lines. */
export const COPIES_PER_LINE = 50;

/**
 * Every status counts, since a rejected row still shows what its reader saw. Only rows holding a
 * class or race token are looked up: the copies settle nothing else.
 */
export async function readerCopiesOf(
  game: Game,
  rows: readonly Pick<Contribution, "id" | "source" | "key" | "locale" | "text">[],
): Promise<Map<number, { id: number; raw: string }[]>> {
  const asked = rows.filter((row) => row.text && /\$[CcRr]/.test(row.text));
  if (asked.length === 0) return new Map();
  const group = (row: Pick<Contribution, "source" | "key" | "locale">) => `${row.source}\u0000${row.key}\u0000${row.locale}`;
  const { rows: copies } = await db().query<Pick<Contribution, "id" | "source" | "key" | "locale" | "raw">>(
    `select "id", "source", "key", "locale", "raw"
       from (select c."id", c."source", c."key", c."locale", c."raw",
                    row_number() over (partition by c."source", c."key", c."locale" order by c."id" desc) as "rank"
               from ${tableOf(game, "contribution")} c
               join (select distinct * from unnest($1::text[], $2::text[], $3::text[]) as k ("source", "key", "locale")) k
                 on c."source" = k."source" and c."key" = k."key" and c."locale" = k."locale") ranked
      where "rank" <= $4`,
    [asked.map((row) => row.source), asked.map((row) => row.key), asked.map((row) => row.locale), COPIES_PER_LINE],
  );
  const byGroup = new Map<string, { id: number; raw: string }[]>();
  for (const copy of copies) {
    const list = byGroup.get(group(copy)) ?? [];
    list.push({ id: copy.id, raw: copy.raw });
    byGroup.set(group(copy), list);
  }
  return new Map(asked.map((row) => [row.id, (byGroup.get(group(row)) ?? []).filter((copy) => copy.id !== row.id)]));
}
