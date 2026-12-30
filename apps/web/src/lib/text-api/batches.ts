import "server-only";

import { fileIndex } from "@/lib/audio";
import { momentOf } from "@/lib/contributions/naming";
import { ALL_TEAMS, query, withTeam, type TeamId } from "@/lib/db";
import { DEFAULT_GAME } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import { restoreName, retireName, type NameKind } from "@/lib/names/store";
import { clearOverride, writeOverride } from "@/lib/quests/overrides";
import type { LineSource } from "@/lib/sections";
import { asTeam } from "@/lib/teams/acting";
import { tableOf } from "@/lib/tables";
import { gameOf, gameOfTeam, ownerOf, readAs } from "@/lib/teams/store";
import { clearTextOverride } from "@/lib/text-overrides/store";

import { describeError } from "./errors";
import type { Layer } from "./guard";
import { sections } from "./index";
import type { NameTarget } from "./types";

export async function createBatch(args: {
  userId: string;
  tokenId: string;
  lang: Lang;
  section: LineSource;
  itemCount: number;
  note: string | null;
}): Promise<string> {
  const rows = await query<{ id: string }>(
    `insert into "api_batch" ("userId", "tokenId", "lang", "section", "itemCount", "note")
     values ($1, $2, $3, $4, $5, $6)
     returning "id"`,
    [args.userId, args.tokenId, args.lang, args.section, args.itemCount, args.note],
  );
  return rows[0].id;
}

type Batch = {
  id: string;
  userId: string;
  lang: Lang;
  section: LineSource;
  itemCount: number;
  note: string | null;
  createdAt: string;
};

type BatchRow = Omit<Batch, "createdAt"> & { createdAt: Date };

const toBatch = ({ createdAt, ...row }: BatchRow): Batch => ({ ...row, createdAt: createdAt.toISOString() });

const COLUMNS = `"id", "userId", "lang", "section", "itemCount", "note", "createdAt"`;

export async function getBatch(id: string): Promise<Batch | null> {
  const rows = await query<BatchRow>(`select ${COLUMNS} from "api_batch" where "id" = $1`, [id]);
  return rows[0] ? toBatch(rows[0]) : null;
}

export async function listBatches(userId: string, lang: Lang): Promise<Batch[]> {
  const rows = await query<BatchRow>(
    `select ${COLUMNS} from "api_batch"
      where "userId" = $1 and "lang" = $2
      order by "createdAt" desc, "id"
      limit 50`,
    [userId, lang],
  );
  return rows.map(toBatch);
}

type UndoResult = {
  /** The line id, or for a name the entity id: a name belongs to its entity, not to one line. */
  id: string;
  variant?: number;
  entity?: NameTarget;
  field: "text" | "name" | "override";
  status: "restored" | "retired" | "skipped";
  reason?: "edited_since" | "gender_split" | "not_allowed" | "retired_original" | "error";
  message?: string;
};

type Outcome = Pick<UndoResult, "status" | "reason">;

type Edit = {
  kind: "text.edited" | "name.edited" | "override.set" | "override.cleared";
  source: LineSource;
  /** The line id, or for a name its entity, or for a quest override its file. */
  subject: string;
  lineId: string | null;
  teamId: TeamId | null;
  detail: { version: number; previous?: number | null; variant?: number; replaces?: string[] };
  /** An override's text before the edit and after it, null where there was none. */
  before: string | null;
  after: string | null;
};

const isOverride = (edit: Edit) => edit.kind === "override.set" || edit.kind === "override.cleared";

/**
 * As every team: the batch's owner has already been checked, and the language may have moved
 * team or have none since the edits were logged, which must not hide them from the undo.
 */
async function editsOf(batchId: string): Promise<Edit[]> {
  return withTeam(ALL_TEAMS, async (client) => {
    const { rows } = await client.query<Edit>(
      `select "kind", "source", "subject", "lineId", "teamId",
              "detail" - 'text' - 'short' - 'name' - 'note' - 'before' as "detail",
              "detail"->>'before' as "before", "detail"->>'text' as "after"
         from "activity"
        where "detail" ? 'apiBatchId' and "detail"->>'apiBatchId' = $1
          and "kind" in ('text.edited', 'name.edited', 'override.set', 'override.cleared')
        order by "id" desc`,
      [batchId],
    );
    return rows;
  });
}

function nameTargetOf(edit: Edit): NameTarget {
  const at = edit.subject.indexOf(":");
  return { kind: edit.subject.slice(0, at) as NameKind, entityId: edit.subject.slice(at + 1) };
}

type Head = Pick<UndoResult, "id" | "variant" | "entity" | "field">;

/**
 * A quest override is logged by file, which names no variant. Undefined where the corpus cannot
 * be read, which must not stop the undo.
 */
async function questVariant(lang: Lang, edit: Edit): Promise<number | undefined> {
  try {
    const line = (await fileIndex(lang)).get(edit.subject);
    return line && line.lineId === edit.lineId ? (line.variant ?? 0) : 0;
  } catch (error) {
    console.error("text-api: no corpus to name an undone quest override by", error);
    return undefined;
  }
}

async function headOf(lang: Lang, section: LineSource, edit: Edit): Promise<Head> {
  if (isOverride(edit)) {
    const id = edit.lineId ?? edit.subject;
    const variant = edit.source === "quests" ? await questVariant(lang, edit) : undefined;
    return { id, ...(variant === undefined ? {} : { variant }), field: "override" };
  }
  if (edit.kind === "name.edited") {
    const entity = nameTargetOf(edit);
    return { id: entity.entityId, entity, field: "name" };
  }
  return { id: edit.subject, ...(section === "quests" ? { variant: edit.detail.variant ?? 0 } : {}), field: "text" };
}

async function undoText(section: LineSource, lang: Lang, edit: Edit, by: string): Promise<Outcome> {
  const api = sections[section];
  const id = edit.subject;
  const { version, previous = null, replaces } = edit.detail;
  const variant = edit.detail.variant ?? 0;

  // A moment is one plain line or two gendered ones, and moving the flag on one line cannot turn
  // it back into the other shape.
  if (replaces?.length || (previous === null && momentOf(id) !== id)) {
    return { status: "skipped", reason: "gender_split" };
  }
  if ((await api.version(lang, id, variant)) !== version) {
    return { status: "skipped", reason: "edited_since" };
  }
  if (previous === null) {
    await api.retire(lang, id, variant, version, by);
    return { status: "retired" };
  }
  await api.restore(lang, id, variant, previous, by);
  return { status: "restored" };
}

/** Either write refuses a name no longer at `version`, which restoreBatch reports as edited since. */
async function undoName(lang: Lang, edit: Edit, by: string): Promise<Outcome> {
  const { kind, entityId } = nameTargetOf(edit);
  const { version, previous = null } = edit.detail;
  if (previous === null) {
    await retireName(kind, entityId, lang, version, by);
    return { status: "retired" };
  }
  await restoreName(kind, entityId, lang, previous, version, by);
  return { status: "restored" };
}

/**
 * The acting team's override on the edit's line, null where it has none. One row, not the memo:
 * every undone override forgets the memo, so a long undo would read the whole layer per edit.
 */
async function currentOverride(lang: Lang, edit: Edit): Promise<string | null> {
  const [row] =
    edit.source === "quests"
      ? await readAs<{ text: string }>(lang, `select "text" from "line_override" where "lang" = $1 and "file" = $2`, [
          lang,
          edit.subject,
        ])
      : await readAs<{ text: string }>(
          lang,
          `select "text" from "text_override" where "lang" = $1 and "source" = $2 and "lineId" = $3`,
          [lang, edit.source, edit.subject],
        );
  return row?.text ?? null;
}

/** A quest override is logged by file, which names no variant, so any current row of the line counts. */
async function hasOriginal(lang: Lang, source: LineSource, lineId: string): Promise<boolean> {
  if (source !== "quests") return (await sections[source].version(lang, lineId, 0)) !== null;
  const game = await gameOf(lang);
  const rows = await query(
    `select 1 from ${tableOf(game, "quest_line")} where "lineId" = $1 and "lang" = $2 and "isCurrent" limit 1`,
    [lineId, lang],
  );
  return rows.length > 0;
}

/**
 * In the team that made the edit, not a site owner's own. Taking back an override needs no
 * original under it, so it still goes after the original is retired; putting one back does.
 */
async function undoOverride(lang: Lang, edit: Edit, by: string): Promise<Outcome> {
  return asTeam(lang, edit.teamId, async () => {
    if ((await currentOverride(lang, edit)) !== edit.after) return { status: "skipped", reason: "edited_since" };
    const { before } = edit;
    const lineId = edit.lineId ?? edit.subject;
    if (before === null) {
      if (edit.source === "quests") await clearOverride(lang, edit.subject, by);
      else await clearTextOverride({ source: edit.source, lang, lineId, by });
      return { status: "retired" };
    }
    if (!(await hasOriginal(lang, edit.source, lineId))) return { status: "skipped", reason: "retired_original" };
    if (edit.source === "quests") {
      await writeOverride(lang, edit.subject, lineId, before, by);
    } else {
      // Through the section, which reads the original the override's drift hash is taken from.
      const args = { lang, id: lineId, variant: 0, text: before, by, expectedVersion: null };
      await sections[edit.source].saveOverride(args);
    }
    return { status: "restored" };
  });
}

/**
 * An edit of an original or a name, undone in the game it was made in. The person may have moved
 * to a team of the other game since, whose text they hold no right to by this batch's language.
 */
async function undoOriginal(batch: Batch, edit: Edit, { by, admin }: Restorer): Promise<Outcome> {
  const undo = () =>
    edit.kind === "name.edited" ? undoName(batch.lang, edit, by) : undoText(batch.section, batch.lang, edit, by);
  const game = edit.teamId ? await gameOfTeam(edit.teamId) : DEFAULT_GAME;
  if (game === (await gameOf(batch.lang))) return undo();
  return admin ? asTeam(batch.lang, edit.teamId, undo) : { status: "skipped", reason: "not_allowed" };
}

type Restorer = { by: string; layers: Record<Layer, boolean>; admin: boolean };

/** Each edit stands alone, as it did when written: one line that fails must not stop the rest. */
export async function restoreBatch(batch: Batch, { by, layers, admin }: Restorer): Promise<UndoResult[]> {
  const results: UndoResult[] = [];
  let acting: { team: TeamId | undefined } | undefined;
  const actingTeam = async () => (acting ??= { team: await ownerOf(batch.lang) }).team;
  for (const edit of await editsOf(batch.id)) {
    const head = await headOf(batch.lang, batch.section, edit);
    try {
      const allowed = isOverride(edit)
        ? layers.override && (admin || (await actingTeam()) === edit.teamId)
        : layers.original;
      if (!allowed) {
        results.push({ ...head, status: "skipped", reason: "not_allowed" });
        continue;
      }
      const outcome = isOverride(edit)
        ? await undoOverride(batch.lang, edit, by)
        : await undoOriginal(batch, edit, { by, layers, admin });
      results.push({ ...head, ...outcome });
    } catch (error) {
      const { code, message } = describeError(error);
      results.push({ ...head, status: "skipped", reason: code === "conflict" ? "edited_since" : "error", message });
    }
  }
  return results;
}
