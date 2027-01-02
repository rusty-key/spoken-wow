/**
 * The spoken text someone has rewritten by hand, and where generation reads it from.
 *
 * Keyed on the store-relative file, as the take table is and for the same reason: one mp3
 * is spoken by up to many NPCs, so a rewrite necessarily changes what all of them say. See
 * the header of migration 0012 for why rewriting the spoken text cannot rename that file.
 *
 * A file has the same name in every language, so an override is its language's, and is read and
 * written as that language's team.
 */
import { auditDetail, type ApiAudit } from "../activity/kinds";
import { recordActivity } from "../activity/store";
import { fileIndex } from "../audio";
import type { CorpusLine } from "../corpus";
import { shapedText, takeHash } from "../generation/files";
import { npcDirections } from "../generation/npc-direction";
import { LAYOUTS } from "../generation/layout";
import { currentConfig } from "../generation/settings";
import { spokenHash } from "../generation/spoken-hash";
import type { Lang } from "../lang";
import { forgetLang, memoByTeamLang } from "../memo";
import { queryAs, readAs } from "../teams/store";
import { inheritedFiles, overrideOf, type LineOverride } from "./override";

type OverrideRow = {
  file: string;
  lineId: string;
  text: string;
  updatedAt: Date;
  updatedBy: string | null;
  originalHash: string | null;
};

function toOverride(row: OverrideRow): LineOverride {
  return {
    file: row.file,
    lineId: row.lineId,
    text: row.text,
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
    originalHash: row.originalHash,
  };
}

async function stamp(lang: Lang): Promise<string> {
  const rows = await readAs<{ stamp: string | null }>(
    lang,
    `select count(*)::text || ':' || coalesce(max("updatedAt")::text, '-') as stamp
       from "line_override" where "lang" = $1`,
    [lang],
  );
  // The count is load-bearing: a delete leaves max(updatedAt) where it was, so a timestamp
  // alone would keep serving an override that no longer exists.
  return rows[0]?.stamp ?? "-";
}

const cacheKey = Symbol.for("wow-voiceover.line-overrides");

/**
 * A language's overrides, by file. Memoised behind the stamp because search needs them for every
 * row of every page, and regeneration needs them to be right rather than
 * recent - pm2 runs two workers, and an edit made on one must reach the other.
 *
 * The whole language because there are tens of these, not thousands: an override is a line
 * someone sat down and rewrote.
 */
export async function readOverrides(lang: Lang): Promise<Map<string, LineOverride>> {
  return memoByTeamLang(cacheKey, lang, await stamp(lang), async () => {
    const rows = await readAs<OverrideRow>(
      lang,
      `select "file", "lineId", "text", "updatedAt", "updatedBy", "originalHash"
         from "line_override" where "lang" = $1`,
      [lang],
    );
    return new Map(rows.map((r) => [r.file, toOverride(r)]));
  });
}

export async function writeOverride(
  lang: Lang,
  file: string,
  lineId: string,
  text: string,
  // Nullable to match the column, which is SET NULL: who rewrote a line outlives the account.
  userId: string | null,
  audit?: ApiAudit,
): Promise<{ override: LineOverride; before: string | null }> {
  const index = await fileIndex(lang);
  const original = index.get(file);
  const said = await spokenHashes(lang, file, text, index);
  // "before" is read in the same statement, from the snapshot the upsert started with, so
  // the log says what this write replaced and not what a concurrent one did.
  const { rows } = await queryAs<OverrideRow & { before: string | null }>(
    lang,
    `with "was" as (select "text" from "line_override" where "file" = $1 and "lang" = $6)
     insert into "line_override" ("file", "lineId", "text", "updatedBy", "originalHash", "lang", "spokenHashes")
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict ("teamId", "lang", "file") do update
        set "text" = excluded."text",
            "lineId" = excluded."lineId",
            "updatedAt" = now(),
            "updatedBy" = excluded."updatedBy",
            "originalHash" = excluded."originalHash",
            "spokenHashes" = excluded."spokenHashes"
     returning "file", "lineId", "text", "updatedAt", "updatedBy", "originalHash",
               (select "text" from "was") as "before"`,
    [file, lineId, text, userId, original ? spokenHash(original.text) : null, lang, said],
  );
  forgetOverrides(lang);
  const { before, ...row } = rows[0];
  // Saving the text the line already says is not a rewrite, and would only bury real ones.
  if (before !== text) {
    await recordActivity({
      kind: "override.set",
      lang,
      actorId: userId,
      source: "quests",
      subject: file,
      lineId,
      detail: { text, before, ...auditDetail(audit, null) },
    });
  }
  return { override: toOverride(row), before };
}

/**
 * Every hash a take speaking `text` as this override can carry: one per file that resolves to it
 * (its own and its voices') and per layout, since each shapes the words with its own voice's
 * direction and its NPC's. Null for a file no line names, which no take can speak.
 */
async function spokenHashes(
  lang: Lang,
  file: string,
  text: string,
  index: Map<string, CorpusLine>,
): Promise<string[] | null> {
  const own = new Map([[file, { file } as LineOverride]]);
  const stem = file.replace(/\.mp3$/, "");
  const lines = [...index].filter(([f]) => f.startsWith(stem) && overrideOf(own, f)).map(([, line]) => line);
  if (lines.length === 0) return null;
  const [{ raceTags }, npcDirectionOf] = await Promise.all([currentConfig(lang), npcDirections(lang)]);
  return [
    ...new Set(
      lines.flatMap((line) => {
        const npc = npcDirectionOf(line);
        return LAYOUTS.map((l) => takeHash(shapedText(text, lang, line, l, raceTags, npc), l, line.voice, raceTags, npc));
      }),
    ),
  ];
}

/**
 * Adds a take's hash to the override it spoke. The hashes a save predicts miss a take whose
 * voice's direction changed since, and an override saved before they existed has none, so
 * without this such a take never publishes the override it speaks. Only while the override
 * still holds `text`: a save during generation replaced it with words this take does not say.
 */
export async function markSpoken(lang: Lang, file: string, text: string, hash: string): Promise<void> {
  await queryAs(
    lang,
    `update "line_override" set "spokenHashes" = array_append(coalesce("spokenHashes", '{}'), $4)
      where "lang" = $1 and "file" = $2 and "text" = $3 and not ($4 = any(coalesce("spokenHashes", '{}')))`,
    [lang, file, text, hash],
  );
}

/**
 * Reverts one row of the explorer, which for a voice's file is more than deleting that file's
 * override: it also shows the one it inherits (inheritedFiles).
 *
 * An inherited override goes too once no line names its file, as no row is left to revert it
 * from. The other voices that took it get their own copy, so they keep saying it. One whose file
 * a line still names is that line's: "shared" when it is all this row has.
 */
export async function revertOverride(lang: Lang, file: string, by: string | null): Promise<"removed" | "none" | "shared"> {
  const [overrides, index] = await Promise.all([readOverrides(lang), fileIndex(lang)]);
  const inherited = inheritedFiles(file).filter((from) => overrides.has(from));
  if (!overrides.has(file) && inherited[0] && index.has(inherited[0])) return "shared";

  const orphans = inherited.filter((from) => !index.has(from));
  const heirs = [...index.keys()].flatMap((heir) => {
    if (heir === file || overrides.has(heir)) return [];
    const from = inheritedFiles(heir).find((each) => overrides.has(each));
    return from && orphans.includes(from) ? [{ heir, from }] : [];
  });
  // One statement, so no voice is ever left between the delete and its copy. A copy takes a new
  // "updatedAt", or the memo's stamp could read the same before and after.
  const { rows } = await queryAs<{ file: string; lineId: string; text: string }>(
    lang,
    `with "gone" as (
       delete from "line_override" where "lang" = $1 and "file" = any($2::text[]) returning *
     ), "copied" as (
       insert into "line_override" ("file", "lineId", "text", "updatedBy", "originalHash", "lang", "spokenHashes")
       select h."heir", g."lineId", g."text", g."updatedBy", g."originalHash", g."lang", g."spokenHashes"
         from unnest($3::text[], $4::text[]) h("heir", "from")
         join "gone" g on g."file" = h."from"
       on conflict do nothing
     )
     select "file", "lineId", "text" from "gone"`,
    [lang, [file, ...orphans], heirs.map((h) => h.heir), heirs.map((h) => h.from)],
  );
  forgetOverrides(lang);
  for (const row of rows) await recordCleared(lang, row.file, row, by);
  return rows.length > 0 ? "removed" : "none";
}

async function recordCleared(
  lang: Lang,
  file: string,
  row: { lineId: string; text: string },
  by: string | null,
  audit?: ApiAudit,
): Promise<void> {
  await recordActivity({
    kind: "override.cleared",
    lang,
    actorId: by,
    source: "quests",
    subject: file,
    lineId: row.lineId,
    detail: { before: row.text, ...auditDetail(audit, null) },
  });
}

/** `by` is who reverted it, for the activity log: the delete leaves nothing else behind. */
export async function clearOverride(
  lang: Lang,
  file: string,
  by: string | null,
  audit?: ApiAudit,
): Promise<boolean> {
  const { rows } = await queryAs<{ lineId: string; text: string }>(
    lang,
    `delete from "line_override" where "file" = $1 and "lang" = $2 returning "lineId", "text"`,
    [file, lang],
  );
  forgetOverrides(lang);
  if (rows[0]) await recordCleared(lang, file, rows[0], by, audit);
  return rows.length > 0;
}

/**
 * Forget the memo after a write in this worker.
 *
 * The stamp would notice on the next read anyway, but not always in time: `updatedAt` is
 * `now()`, and a read landing in the same transaction timestamp would see an unchanged stamp
 * and serve the text that was just replaced - to the person who just replaced it.
 *
 * One language only: every other would hash its takes again to find the same ones outdated.
 */
export function forgetOverrides(lang: Lang): void {
  forgetLang(cacheKey, lang);
}

/** The text that would actually be sent for a line, before pronunciation rules. */
export function effectiveText(
  line: { text: string },
  file: string,
  overrides: Map<string, LineOverride>,
): string {
  return overrideOf(overrides, file)?.text ?? line.text;
}
