// SERVER ONLY. English is the only language stories have; the column is there for the others.

import "server-only";

import { isDeepStrictEqual } from "node:util";

import type { PoolClient } from "pg";

import { auditDetail, type ApiAudit } from "@/lib/activity/kinds";
import { recordActivity } from "@/lib/activity/store";
import { query } from "@/lib/db";
import { BASE_LANG } from "@/lib/lang";
import { plural } from "@/lib/plural";
import { withTextTeam } from "@/lib/teams/store";

import { mintKey, settleKeys } from "./keys";
import { kindOf, linePath, textOf, type Problem, type StoryDoc } from "./types";
import { validateStory } from "./validate";
import { zoneIds } from "./zones";

export class StoryConflict extends Error {
  /** `currentVersion` is null for a story that does not exist. */
  constructor(
    message: string,
    readonly currentVersion: number | null,
  ) {
    super(message);
  }
}
export class StoryMissing extends Error {}
export class StoryInvalid extends Error {
  constructor(readonly problems: Problem[]) {
    super(`the story has ${plural(problems.length, "problem")}`);
  }
}

export type StoredStory = {
  id: string;
  version: number;
  doc: StoryDoc;
  archivedAt: string | null;
  editedBy: string | null;
  note: string | null;
  createdAt: string;
};

export type StorySummary = Pick<StoryDoc, "title" | "teller" | "places"> & {
  id: string;
  version: number;
  lines: number;
  voicedLines: number;
  archivedAt: string | null;
};

export type StoryVersionInfo = {
  version: number;
  isCurrent: boolean;
  origin: "uploaded" | "edited";
  /** Null for an account since removed. */
  editedByName: string | null;
  note: string | null;
  createdAt: string;
};

type Row = Omit<StoredStory, "archivedAt" | "createdAt"> & { archivedAt: Date | null; createdAt: Date };

const SELECT = `select s."id", v."version", v."doc", s."archivedAt", v."editedBy", v."note", v."createdAt"
                  from "story" s join "story_version" v on v."storyId" = s."id" and v."lang" = '${BASE_LANG}'`;

function toStory(row: Row): StoredStory {
  return { ...row, archivedAt: row.archivedAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() };
}

/** Archived and not, unless `archived` asks for one of them. */
export async function listStories({ archived }: { archived?: boolean } = {}): Promise<StorySummary[]> {
  const rows = await query<Row>(
    `${SELECT} where v."isCurrent" and ($1::boolean is null or (s."archivedAt" is not null) = $1) order by lower(v."doc"->>'title'), s."id"`,
    [archived ?? null],
  );
  return rows.map((row) => {
    const lines = row.doc.parts.flatMap((part) => part.lines);
    return {
      id: row.id,
      title: row.doc.title,
      teller: row.doc.teller,
      places: row.doc.places,
      version: row.version,
      lines: lines.length,
      voicedLines: lines.filter((line) => kindOf(line) !== "emote").length,
      archivedAt: row.archivedAt?.toISOString() ?? null,
    };
  });
}

/** The current version unless one is asked for. */
export async function readStory(id: string, version?: number): Promise<StoredStory | null> {
  const [row] = await query<Row>(
    `${SELECT} where s."id" = $1 and case when $2::int is null then v."isCurrent" else v."version" = $2 end`,
    [id, version ?? null],
  );
  return row ? toStory(row) : null;
}

/** The stories that are not archived as they stand now, or those of them that are named. */
export async function currentStories(ids?: string[]): Promise<StoredStory[]> {
  const rows = await query<Row>(
    `${SELECT} where v."isCurrent" and s."archivedAt" is null and ($1::text[] is null or s."id" = any($1))
      order by lower(v."doc"->>'title'), s."id"`,
    [ids ?? null],
  );
  return rows.map(toStory);
}

/** Newest first. */
export async function storyVersions(id: string): Promise<StoryVersionInfo[]> {
  const rows = await query<Omit<StoryVersionInfo, "createdAt"> & { createdAt: Date }>(
    `select v."version", v."isCurrent", v."origin", u."name" as "editedByName", v."note", v."createdAt"
       from "story_version" v left join "user" u on u."id" = v."editedBy"
      where v."storyId" = $1 and v."lang" = $2 order by v."version" desc`,
    [id, BASE_LANG],
  );
  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/** The story locked for the transaction, with its current version, or null when there is none. */
async function lockStory(client: PoolClient, id: string): Promise<{ archived: boolean; current: StoredStory | null } | null> {
  const { rows } = await client.query<{ archived: boolean }>(
    `select "archivedAt" is not null as "archived" from "story" where "id" = $1 for update`,
    [id],
  );
  if (!rows[0]) return null;
  const { rows: current } = await client.query<Row>(`${SELECT} where s."id" = $1 and v."isCurrent"`, [id]);
  return { archived: rows[0].archived, current: current[0] ? toStory(current[0]) : null };
}

function refuseArchived(id: string, story: { archived: boolean; current: StoredStory | null }): void {
  if (story.archived) throw new StoryConflict(`${id} is archived`, story.current?.version ?? null);
}

async function clearCurrent(client: PoolClient, id: string): Promise<void> {
  await client.query(
    `update "story_version" set "isCurrent" = false where "storyId" = $1 and "lang" = $2 and "isCurrent"`,
    [id, BASE_LANG],
  );
}

/**
 * Voiced lines whose words are said elsewhere, here or in another story. A listener's game knows a
 * line by its words, so it could take one for the other.
 */
async function repeatedLines(client: PoolClient, id: string, doc: StoryDoc): Promise<Problem[]> {
  const { rows } = await client.query<{ storyId: string; doc: StoryDoc }>(
    `select v."storyId", v."doc" from "story_version" v join "story" s on s."id" = v."storyId"
      where v."isCurrent" and v."lang" = $2 and s."archivedAt" is null and s."id" <> $1`,
    [id, BASE_LANG],
  );
  const said = new Map<string, string>();
  for (const other of rows) {
    for (const line of other.doc.parts.flatMap((part) => part.lines)) {
      if (kindOf(line) !== "emote") said.set(textOf(line), `in the story ${other.storyId}`);
    }
  }
  const warnings: Problem[] = [];
  doc.parts.forEach((part, p) =>
    part.lines.forEach((line, l) => {
      if (kindOf(line) === "emote") return;
      const path = linePath(p, l);
      const where = said.get(textOf(line));
      if (where) warnings.push({ path, message: `the same words are ${where}` });
      else said.set(textOf(line), `at ${path}`);
    }),
  );
  return warnings;
}

type Saved = {
  story: StoredStory;
  wrote: boolean;
  created: boolean;
  kept: number;
  added: number;
  removed: number;
  warnings: Problem[];
};

/** Thrown to roll a dry run back with its answer. */
class DryRun extends Error {
  constructor(readonly saved: Saved) {
    super("dry run");
  }
}

/**
 * Creates a story, or makes `input` its new current version.
 *
 * `expectedVersion` is the version the sender started from, null for a story they mean to create.
 * It is not optional for one that exists: a script holding last week's copy would undo every
 * edit since without knowing.
 */
export async function saveStory(args: {
  id: string;
  input: unknown;
  expectedVersion: number | null;
  note: string | null;
  by: string;
  origin: "uploaded" | "edited";
  dryRun?: boolean;
  audit?: ApiAudit;
}): Promise<Saved> {
  const { id, by, expectedVersion } = args;
  const valid = validateStory(args.input, id, zoneIds);
  if (!valid.ok) throw new StoryInvalid(valid.problems);

  try {
    return await withTextTeam(BASE_LANG, async (client, team) => {
      // Two first saves of one id meet here: the second waits for the first and then finds its row.
      await client.query(`insert into "story" ("id", "createdBy") values ($1, $2) on conflict do nothing`, [id, by]);
      const locked = (await lockStory(client, id))!;
      refuseArchived(id, locked);
      const { current } = locked;
      const currentVersion = current?.version ?? null;
      if (expectedVersion !== currentVersion) {
        throw new StoryConflict(
          currentVersion === null
            ? `there is no story ${id} yet: leave expectedVersion out to create it`
            : `${id} is at version ${currentVersion}: send that as expectedVersion once you have its changes`,
          currentVersion,
        );
      }

      const { rows: keys } = await client.query<{ key: string }>(
        `select "key" from "story_line_key" where "storyId" = $1`,
        [id],
      );
      const settled = settleKeys(valid.draft, current?.doc ?? null, new Set(keys.map((row) => row.key)), mintKey);
      if (!settled.ok) throw new StoryInvalid(settled.problems);
      const { doc, kept, minted, removed } = settled.settled;
      const counts = { kept, added: minted.length, removed, warnings: await repeatedLines(client, id, doc) };

      if (current && isDeepStrictEqual(doc, current.doc)) {
        return { story: current, wrote: false, created: false, ...counts };
      }

      await client.query(
        `insert into "story_line_key" ("storyId", "key") select $1, unnest($2::text[])`,
        [id, minted],
      );
      const { rows: last } = await client.query<{ version: number }>(
        `select coalesce(max("version"), 0)::int as "version" from "story_version" where "storyId" = $1 and "lang" = $2`,
        [id, BASE_LANG],
      );
      const version = last[0].version + 1;
      const note = args.note?.trim() || null;
      await clearCurrent(client, id);
      const { rows: inserted } = await client.query<{ createdAt: Date }>(
        `insert into "story_version" ("storyId", "lang", "version", "isCurrent", "doc", "origin", "editedBy", "note")
         values ($1, $2, $3, true, $4, $5, $6, $7) returning "createdAt"`,
        [id, BASE_LANG, version, JSON.stringify(doc), args.origin, by, note],
      );
      await recordActivity(
        {
          team,
          kind: "text.edited",
          lang: BASE_LANG,
          actorId: by,
          source: "stories",
          subject: id,
          detail: { version, note, ...auditDetail(args.audit, currentVersion) },
        },
        client,
      );

      const createdAt = inserted[0].createdAt.toISOString();
      const saved: Saved = {
        story: { id, version, doc, archivedAt: null, editedBy: by, note, createdAt },
        wrote: true,
        created: current === null,
        ...counts,
      };
      if (args.dryRun) throw new DryRun({ ...saved, wrote: false });
      return saved;
    });
  } catch (error) {
    if (error instanceof DryRun) return error.saved;
    throw error;
  }
}

/** Makes an earlier version current again without writing a new one. */
export async function restoreStory(args: {
  id: string;
  version: number;
  by: string;
  audit?: ApiAudit;
}): Promise<StoredStory> {
  const { id, version, by } = args;
  return withTextTeam(BASE_LANG, async (client, team) => {
    const locked = await lockStory(client, id);
    if (!locked) throw new StoryMissing(`no story ${id}`);
    refuseArchived(id, locked);
    const { rows } = await client.query<Row>(`${SELECT} where s."id" = $1 and v."version" = $2`, [id, version]);
    if (!rows[0]) throw new StoryMissing(`${id} has no version ${version}`);
    const from = locked.current?.version ?? null;
    if (from === version) return toStory(rows[0]);

    // Two statements: the unique index is checked per row, so one statement flipping both would
    // briefly hold two current rows and be refused.
    await clearCurrent(client, id);
    await client.query(
      `update "story_version" set "isCurrent" = true where "storyId" = $1 and "lang" = $2 and "version" = $3`,
      [id, BASE_LANG, version],
    );
    await recordActivity(
      {
        team,
        kind: "text.restored",
        lang: BASE_LANG,
        actorId: by,
        source: "stories",
        subject: id,
        detail: { version, from, ...auditDetail(args.audit, from) },
      },
      client,
    );
    return toStory(rows[0]);
  });
}

/** Archiving hides a story and stops changes to it. Nothing of it is deleted. */
export async function setArchived(args: {
  id: string;
  archived: boolean;
  by: string;
  audit?: ApiAudit;
}): Promise<void> {
  const { id, archived, by } = args;
  await withTextTeam(BASE_LANG, async (client, team) => {
    const locked = await lockStory(client, id);
    if (!locked) throw new StoryMissing(`no story ${id}`);
    if (locked.archived === archived) return;
    await client.query(`update "story" set "archivedAt" = case when $2 then now() end where "id" = $1`, [id, archived]);
    await recordActivity(
      {
        team,
        kind: archived ? "story.archived" : "story.unarchived",
        lang: BASE_LANG,
        actorId: by,
        source: "stories",
        subject: id,
        detail: auditDetail(args.audit, locked.current?.version ?? null),
      },
      client,
    );
  });
}
