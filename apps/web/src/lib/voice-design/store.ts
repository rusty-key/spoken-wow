/**
 * The workbench's rows (migration 0134). Every read and write is the caller's team's, so a
 * version is the team's rather than its author's.
 */
import "server-only";

import type { PoolClient } from "pg";

import type { Lang } from "@/lib/lang";
import { asTeamOf, readAs } from "@/lib/teams/store";
import { isUuid } from "@/lib/uuid";

import { DesignError } from "./access";
import { sameWords } from "./directions-text";
import { sameLines, type ReviewStatus } from "./groups";
import type {
  Analysis,
  ClipMark,
  Design,
  DesignPreview,
  DesignSample,
  DirectedTake,
  DirectionTarget,
  ReferenceSample,
  FeedbackCategory,
  FeedbackNote,
  GeminiResult,
  Measures,
  Observation,
  PlayerNote,
  Review,
  Showing,
  ShownLine,
  Verdict,
} from "./types";

type DesignRow = {
  id: string;
  lang: string;
  slot: string;
  version: number;
  prompt: string;
  previewText: string;
  previews: DesignPreview[];
  chosenPreview: number | null;
  voiceId: string | null;
  voiceName: string | null;
  holderId: string | null;
  holderName: string | null;
  voiceDeletedAt: Date | null;
  sampleModel: string | null;
  analysisId: string | null;
  note: string | null;
  analysis: Record<string, unknown> | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: Date;
};

const DESIGN_SELECT = `
  select d."id", d."lang", d."slot", d."version", d."prompt", d."previewText", d."previews",
         d."chosenPreview", d."voiceId", d."voiceName", d."holderId", h."name" as "holderName",
         d."voiceDeletedAt", d."sampleModel", d."analysisId", d."note", d."analysis", d."createdBy",
         c."name" as "createdByName", d."createdAt"
    from "voice_design" d
    left join "user" h on h."id" = d."holderId"
    left join "user" c on c."id" = d."createdBy"`;

type SampleRow = Omit<DesignSample, "directed"> & { designId: string; kind: "sample" | "reference" | DirectedKind; createdAt: Date };

type DirectedKind = "directed" | "directed-reference";

const directedTake = (row: SampleRow): DirectedTake => ({
  sha256: row.sha256,
  text: row.text,
  characters: row.characters,
  credits: row.credits,
  voicedAt: row.createdAt.toISOString(),
});
type ShowingRow = {
  id: string;
  designId: string;
  createdAt: Date;
  createdByName: string | null;
  isPublic: boolean;
  samples: ShownLine[] | null;
};
type FeedbackRow = { showingId: string; voter: string; who: string | null; verdict: Verdict; note: string; hidden: boolean; at: Date };

/** The newest showing of the slot of the showing aliased `s`: the version players hear. */
export const NEWEST_SHOWING = `
  (select s2."id" from "voice_design_showing" s2
    where s2."teamId" = s."teamId" and s2."lang" = s."lang" and s2."slot" = s."slot"
    order by s2."id" desc limit 1)`;

function showingsOf(rows: ShowingRow[], byShowing: Map<string, FeedbackRow[]>, current: readonly { sha256: string }[]): Showing[] {
  return rows.map((row) => {
    const own = byShowing.get(row.id) ?? [];
    const counts: Record<Verdict, number> = { fits: 0, close: 0, off: 0, skip: 0 };
    for (const f of own) counts[f.verdict] += 1;
    const notes: FeedbackNote[] = own
      .filter((f) => f.note && !f.hidden)
      .map((f) => ({ voter: f.voter, who: f.who, verdict: f.verdict, note: f.note, at: f.at.toISOString() }));
    return { id: Number(row.id), createdAt: row.createdAt.toISOString(), createdByName: row.createdByName, counts,
      notes,
      samples: row.samples,
      linesChanged: row.samples !== null && !sameLines(row.samples, current),
    };
  });
}
type ReviewRow = Omit<Review, "createdAt" | "id"> & { id: string; designId: string; createdAt: Date };
type SummaryRow = { designId: string; categories: FeedbackCategory[]; read: Record<string, string>; createdByName: string | null; createdAt: Date };

async function assemble(lang: Lang, rows: DesignRow[]): Promise<Design[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const [samples, reviews, showings, feedback, summaries] = await Promise.all([
    readAs<SampleRow>(
      lang,
      `select "designId", "kind", "position", "sha256", "lineId", "text", "npcName", "characters", "credits", "createdAt"
         from "voice_design_clip" where "designId" = any($1::uuid[]) and "kind" in ('sample', 'reference', 'directed', 'directed-reference')
        order by "position"`,
      [ids],
    ),
    readAs<ReviewRow>(
      lang,
      `select r."id", r."designId", r."status", r."note", r."bestPreview", r."clips", r."players", r."observations", r."createdBy",
              u."name" as "createdByName", r."createdAt"
         from "voice_design_review" r left join "user" u on u."id" = r."createdBy"
        where r."designId" = any($1::uuid[])
        order by r."createdAt", r."id"`,
      [ids],
    ),
    readAs<ShowingRow>(
      lang,
      `select s."id", s."designId", s."createdAt", u."name" as "createdByName", s."id" = ${NEWEST_SHOWING} as "isPublic", s."samples"
         from "voice_design_showing" s left join "user" u on u."id" = s."createdBy"
        where s."designId" = any($1::uuid[])
        order by s."id" desc`,
      [ids],
    ),
    readAs<FeedbackRow>(
      lang,
      `select f."showingId", f."voter", u."name" as "who", f."verdict", f."note", f."hiddenAt" is not null as "hidden",
              f."updatedAt" as "at"
         from "voice_feedback" f
         join "voice_design_showing" s on s."id" = f."showingId"
         left join "user" u on u."id" = f."userId"
        where s."designId" = any($1::uuid[])
        order by f."updatedAt" desc`,
      [ids],
    ),
    readAs<SummaryRow>(
      lang,
      `select m."designId", m."result"->'categories' as "categories", m."notes" as "read", u."name" as "createdByName", m."createdAt"
         from "voice_design_feedback_summary" m left join "user" u on u."id" = m."createdBy"
        where m."designId" = any($1::uuid[])`,
      [ids],
    ),
  ]);
  const byShowing = new Map<string, FeedbackRow[]>();
  for (const f of feedback) byShowing.set(f.showingId, [...(byShowing.get(f.showingId) ?? []), f]);
  const summaryOf = new Map(summaries.map((m) => [m.designId, m]));
  return rows.map((row) => {
    const shown = showings.filter((s) => s.designId === row.id);
    const own = samples.filter((s) => s.designId === row.id && s.kind === "sample");
    const reference = samples.find((s) => s.designId === row.id && s.kind === "reference");
    const directed = samples.filter((s) => s.designId === row.id && s.kind === "directed");
    const directedReference = samples.find((s) => s.designId === row.id && s.kind === "directed-reference");
    // A take voiced since with other words (another line, direction or transcript) was not what the directions were written into.
    const directedOf = (plain: SampleRow, found: SampleRow | undefined) => (found && sameWords(found.text, plain.text) ? { directed: directedTake(found) } : {});
    const heard = shown.find((s) => s.isPublic);
    const summary = summaryOf.get(row.id);
    return {
      ...row,
      voiceDeletedAt: row.voiceDeletedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      samples: own.map((row) => {
        const { designId: _, kind: __, createdAt, ...sample } = row;
        return { ...sample, voicedAt: createdAt.toISOString(), ...directedOf(row, directed.find((d) => d.position === row.position && d.lineId === row.lineId)) };
      }),
      ...(reference
        ? {
            referenceSample: {
              sha256: reference.sha256,
              text: reference.text,
              characters: reference.characters,
              credits: reference.credits,
              voicedAt: reference.createdAt.toISOString(),
              ...directedOf(reference, directedReference),
            },
          }
        : {}),
      sampledAt: own.reduce<Date | null>((newest, s) => (!newest || s.createdAt > newest ? s.createdAt : newest), null)?.toISOString() ?? null,
      reviews: reviews
        .filter((r) => r.designId === row.id)
        .map(({ designId: _, ...review }) => ({ ...review, id: Number(review.id), createdAt: review.createdAt.toISOString() })),
      isPublic: !!heard,
      playersHearOlderLines: !!heard?.samples && !sameLines(heard.samples, own),
      showings: showingsOf(shown, byShowing, own),
      feedbackSummary: summary
        ? { categories: summary.categories, read: summary.read, createdByName: summary.createdByName, createdAt: summary.createdAt.toISOString() }
        : null,
    };
  });
}

/** Every version of the team's slots in `lang`, or of one slot: by slot, newest version first. */
export async function listDesigns(lang: Lang, slot: string | null = null): Promise<Design[]> {
  const rows = await readAs<DesignRow>(
    lang,
    `${DESIGN_SELECT} where d."lang" = $1 and ($2::text is null or d."slot" = $2) order by d."slot", d."version" desc`,
    [lang, slot],
  );
  return assemble(lang, rows);
}

export async function readDesign(lang: Lang, id: string): Promise<Design | null> {
  // Ids come from URLs and bodies: Postgres answers a malformed one with a cast error, not "no row".
  if (!isUuid(id)) return null;
  const rows = await readAs<DesignRow>(lang, `${DESIGN_SELECT} where d."lang" = $1 and d."id" = $2`, [lang, id]);
  return (await assemble(lang, rows))[0] ?? null;
}

export type NewDesign = {
  lang: Lang;
  slot: string;
  prompt: string;
  previewText: string;
  previews: DesignPreview[];
  analysisId: string | null;
  /** Gemini's description, for a version drafted by a revision. */
  analysis?: Record<string, unknown> | null;
  /** A voice already in the caller's account, which they hold from the start. */
  voice?: { voiceId: string; voiceName: string };
  userId: string;
};

async function insertPreviews(client: PoolClient, designId: string, previews: DesignPreview[]): Promise<void> {
  for (const [position, preview] of previews.entries()) {
    await client.query(
      `insert into "voice_design_clip" ("designId", "kind", "position", "sha256") values ($1, 'preview', $2, $3)`,
      [designId, position, preview.sha256],
    );
  }
}

/**
 * A kept line keeps its date, so a verdict's marks on it still hold. `at` dates imported lines to
 * their version, so its imported verdicts count as given on them.
 */
async function insertSamples(client: PoolClient, designId: string, samples: DesignSample[], at: string | null = null): Promise<void> {
  for (const sample of samples) {
    await client.query(
      `insert into "voice_design_clip" ("designId", "kind", "position", "sha256", "lineId", "text", "npcName", "characters", "credits", "createdAt")
       values ($1, 'sample', $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
      [designId, sample.position, sample.sha256, sample.lineId, sample.text, sample.npcName, sample.characters, sample.credits, sample.voicedAt ?? at],
    );
  }
}

async function insertReview(client: PoolClient, designId: string, review: NewReview): Promise<void> {
  await client.query(
    `insert into "voice_design_review" ("designId", "status", "note", "bestPreview", "clips", "players", "observations", "createdBy", "createdAt")
     values ($1, $2, $3, $4, $5, $6, $7, $8, coalesce($9::timestamptz, now()))`,
    [
      designId,
      review.status,
      review.note,
      review.bestPreview,
      JSON.stringify(review.clips),
      JSON.stringify(review.players ?? []),
      JSON.stringify(review.observations ?? []),
      review.userId,
      review.at ?? null,
    ],
  );
}

/** The next version of the slot. Two people designing the same slot at once queue on a lock. */
export async function createDesign(input: NewDesign): Promise<Design> {
  const id = await asTeamOf(input.lang, async (client) => {
    await client.query(`select pg_advisory_xact_lock(hashtext('voice_design:' || $1 || ':' || $2))`, [input.lang, input.slot]);
    const { rows } = await client.query<{ id: string }>(
      `insert into "voice_design" ("lang", "slot", "version", "prompt", "previewText", "previews", "analysisId", "createdBy", "analysis",
                                   "voiceId", "voiceName", "holderId")
       select $1, $2, coalesce(max("version"), 0) + 1, $3, $4, $5, $6, $7, $8, $9, $10, case when $9::text is not null then $7 end
         from "voice_design" where "lang" = $1 and "slot" = $2
       returning "id"`,
      [
        input.lang,
        input.slot,
        input.prompt,
        input.previewText,
        JSON.stringify(input.previews),
        input.analysisId,
        input.userId,
        input.analysis ? JSON.stringify(input.analysis) : null,
        input.voice?.voiceId ?? null,
        input.voice?.voiceName ?? null,
      ],
    );
    await insertPreviews(client, rows[0].id, input.previews);
    return rows[0].id;
  });
  return (await readDesign(input.lang, id))!;
}

/**
 * For the round-one import, which carries its own version numbers and dates. One transaction, so
 * a failure leaves nothing behind and the folder can simply be imported again.
 */
export async function importDesign(
  input: NewDesign & {
    version: number;
    chosenPreview: number | null;
    voiceId: string | null;
    voiceName: string | null;
    sampleModel: string | null;
    createdAt: string | null;
    note: string | null;
    voiceDeleted: boolean;
    samples: DesignSample[];
    reviews: NewReview[];
  },
): Promise<string | null> {
  return asTeamOf(input.lang, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into "voice_design"
         ("lang", "slot", "version", "prompt", "previewText", "previews", "chosenPreview", "voiceId", "voiceName",
          "holderId", "sampleModel", "createdBy", "createdAt", "note", "analysis", "voiceDeletedAt")
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $10, coalesce($12::timestamptz, now()), $13, $14,
               case when $15 then coalesce($12::timestamptz, now()) end)
       on conflict ("teamId", "lang", "slot", "version") do nothing
       returning "id"`,
      [
        input.lang,
        input.slot,
        input.version,
        input.prompt,
        input.previewText,
        JSON.stringify(input.previews),
        input.chosenPreview,
        input.voiceId,
        input.voiceName,
        input.userId,
        input.sampleModel,
        input.createdAt,
        input.note,
        input.analysis ? JSON.stringify(input.analysis) : null,
        input.voiceDeleted,
      ],
    );
    if (!rows[0]) return null;
    const id = rows[0].id;
    await insertPreviews(client, id, input.previews);
    await insertSamples(client, id, input.samples, input.createdAt);
    for (const review of input.reviews) await insertReview(client, id, review);
    return id;
  });
}

/**
 * Holds the design's slot until the transaction ends, so a Show to players and a re-voice of the
 * same slot cannot interleave. The slot, or null when there is no such design.
 */
export async function lockSlot(client: PoolClient, lang: Lang | null, id: string): Promise<string | null> {
  const { rows } = await client.query<{ lang: string; slot: string }>(
    `select "lang", "slot" from "voice_design" where "id" = $1 and ($2::text is null or "lang" = $2)`,
    [id, lang],
  );
  if (!rows[0]) return null;
  await client.query(`select pg_advisory_xact_lock(hashtext('voice_design:' || $1 || ':' || $2))`, [rows[0].lang, rows[0].slot]);
  return rows[0].slot;
}

/**
 * Players vote on the lines they hear: replacing a public version's lines would leave their votes
 * on audio that no longer plays. Showing another version lifts it.
 */
export const SHOWN_REFUSAL = "Players hear this version. Show another version to players first.";

async function refuseIfPublic(client: PoolClient, id: string): Promise<void> {
  await lockSlot(client, null, id);
  const { rows } = await client.query(
    `select 1 from "voice_design_showing" s where s."designId" = $1 and s."id" = ${NEWEST_SHOWING}`,
    [id],
  );
  if (rows.length > 0) throw new DesignError(SHOWN_REFUSAL);
}

/**
 * Back to the version before: the slot's newest version goes, with its verdicts, while none of its
 * previews was ever saved. A saved one names a voice in somebody's ElevenLabs account and has lines
 * players may have voted on. A picked voice was never the site's to make, so its version may go
 * until players are shown it. The archived audio stays, and the next version takes its number.
 */
export async function deleteUnsavedVersion(lang: Lang, id: string): Promise<void> {
  await asTeamOf(lang, async (client) => {
    if (!(await lockSlot(client, lang, id))) throw new DesignError("no such design version", 404);
    const { rows } = await client.query<{ version: number; voiceId: string | null; picked: boolean; shown: boolean; newest: number; versions: number }>(
      `select d."version", d."voiceId", coalesce((d."analysis"->>'picked')::boolean, false) as "picked",
              exists (select 1 from "voice_design_showing" s where s."designId" = d."id") as "shown",
              (select max(o."version") from "voice_design" o where o."teamId" = d."teamId" and o."lang" = d."lang" and o."slot" = d."slot")::int as "newest",
              (select count(*) from "voice_design" o where o."teamId" = d."teamId" and o."lang" = d."lang" and o."slot" = d."slot")::int as "versions"
         from "voice_design" d where d."id" = $1`,
      [id],
    );
    const row = rows[0];
    if (row.voiceId !== null && !row.picked) throw new DesignError(`v${row.version} was saved as a voice, so it stays`, 409);
    if (row.shown) throw new DesignError(`players were shown v${row.version}, so it stays with their votes`, 409);
    if (row.version !== row.newest) throw new DesignError(`only the newest version can be deleted, and v${row.version} is not it`, 409);
    if (row.versions < 2) throw new DesignError(`v${row.version} is the slot's only version, with none to go back to`, 409);
    await client.query(`delete from "voice_design" where "id" = $1`, [id]);
  });
}

/** Saving again after a deletion drops the old voice's lines: they are not this voice. */
export async function saveVoice(
  lang: Lang,
  id: string,
  voice: { chosenPreview: number; voiceId: string; voiceName: string; holderId: string },
): Promise<void> {
  await asTeamOf(lang, async (client) => {
    await refuseIfPublic(client, id);
    await client.query(
      `delete from "voice_design_clip" where "designId" = $1 and "kind" in ('sample', 'reference', 'directed', 'directed-reference')`,
      [id],
    );
    await client.query(
      `update "voice_design" set "chosenPreview" = $3, "voiceId" = $4, "voiceName" = $5, "holderId" = $6,
              "voiceDeletedAt" = null, "sampleModel" = null, "sampleSettings" = null
        where "lang" = $1 and "id" = $2`,
      [lang, id, voice.chosenPreview, voice.voiceId, voice.voiceName, voice.holderId],
    );
  });
}

/** The reference text voiced again replaces its row; the audio stays in the archive. */
export async function replaceReferenceSample(lang: Lang, id: string, sample: Omit<ReferenceSample, "voicedAt">): Promise<void> {
  await asTeamOf(lang, async (client) => {
    await client.query(
      `insert into "voice_design_clip" ("designId", "kind", "position", "sha256", "text", "characters", "credits") values ($1, 'reference', 0, $2, $3, $4, $5)
       on conflict ("designId", "kind", "position") do update
         set "sha256" = excluded."sha256", "text" = excluded."text", "characters" = excluded."characters", "credits" = excluded."credits", "createdAt" = now()`,
      [id, sample.sha256, sample.text, sample.characters, sample.credits],
    );
  });
}

/** The line voiced with stage directions, beside its plain take: one per line, the newest. */
export async function replaceDirectedTake(
  lang: Lang,
  id: string,
  target: DirectionTarget,
  take: { sha256: string; lineId: string | null; text: string; characters: number; credits: number | null },
): Promise<void> {
  const [kind, position]: [DirectedKind, number] = target === "reference" ? ["directed-reference", 0] : ["directed", target];
  await asTeamOf(lang, async (client) => {
    await client.query(
      `insert into "voice_design_clip" ("designId", "kind", "position", "sha256", "lineId", "text", "characters", "credits") values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict ("designId", "kind", "position") do update
         set "sha256" = excluded."sha256", "lineId" = excluded."lineId", "text" = excluded."text", "characters" = excluded."characters",
             "credits" = excluded."credits", "createdAt" = now()`,
      [id, kind, position, take.sha256, take.lineId, take.text, take.characters, take.credits],
    );
  });
}

/** A re-sample replaces the rows; the audio they named stays in the archive. */
export async function replaceSamples(
  lang: Lang,
  id: string,
  samples: DesignSample[],
  made: { model: string; settings: Record<string, unknown> },
): Promise<void> {
  await asTeamOf(lang, async (client) => {
    // A shown version may be voiced again: its showing keeps the lines players hear.
    await lockSlot(client, null, id);
    await client.query(`delete from "voice_design_clip" where "designId" = $1 and "kind" = 'sample'`, [id]);
    await insertSamples(client, id, samples);
    await client.query(
      `update "voice_design" set "sampleModel" = $2, "sampleSettings" = $3 where "id" = $1`,
      [id, made.model, JSON.stringify(made.settings)],
    );
  });
}

export type NewReview = {
  status: ReviewStatus;
  note: string;
  bestPreview: number | null;
  clips: Record<string, ClipMark>;
  /** Players' notes picked to act on; an imported verdict has none. */
  players?: PlayerNote[];
  /** What's different's findings the reviewer added; an imported verdict has none. */
  observations?: Observation[];
  userId: string;
  /** The import's own date; now otherwise. */
  at?: string | null;
};

export async function addReview(lang: Lang, id: string, review: NewReview): Promise<void> {
  await asTeamOf(lang, (client) => insertReview(client, id, review));
}

export async function removeReview(lang: Lang, designId: string, reviewId: number): Promise<boolean> {
  if (!isUuid(designId)) return false;
  return asTeamOf(lang, async (client) => {
    const { rowCount } = await client.query(
      `delete from "voice_design_review" r using "voice_design" d
        where r."id" = $3 and r."designId" = $2 and d."id" = r."designId" and d."lang" = $1`,
      [lang, designId, reviewId],
    );
    return (rowCount ?? 0) > 0;
  });
}

/** Summarising again replaces the version's summary: the newer one has read every note. */
export async function saveFeedbackSummary(
  lang: Lang,
  designId: string,
  input: { categories: FeedbackCategory[]; read: Record<string, string>; model: string; userId: string },
): Promise<void> {
  await asTeamOf(lang, (client) =>
    client.query(
      `insert into "voice_design_feedback_summary" ("designId", "result", "notes", "model", "createdBy")
       select d."id", $3, $4, $5, $6 from "voice_design" d where d."id" = $1 and d."lang" = $2
       on conflict ("designId") do update
         set "result" = excluded."result", "notes" = excluded."notes", "model" = excluded."model",
             "createdBy" = excluded."createdBy", "createdAt" = now()`,
      [designId, lang, JSON.stringify({ categories: input.categories }), JSON.stringify(input.read), input.model, input.userId],
    ),
  );
}

/** Another version of `lang`'s team, in any of its languages, that this account voice still voices. */
export async function voiceUsedBy(lang: Lang, voiceId: string, exceptId: string): Promise<{ lang: string; slot: string; version: number } | null> {
  const rows = await readAs<{ lang: string; slot: string; version: number }>(
    lang,
    `select "lang", "slot", "version" from "voice_design"
      where "voiceId" = $1 and "id" <> $2 and "voiceDeletedAt" is null
      limit 1`,
    [voiceId, exceptId],
  );
  return rows[0] ?? null;
}

export async function markVoiceDeleted(lang: Lang, id: string): Promise<void> {
  await asTeamOf(lang, (client) =>
    client.query(`update "voice_design" set "voiceDeletedAt" = now() where "lang" = $1 and "id" = $2`, [lang, id]),
  );
}

/** Whether a clip of the caller's team names these bytes: the audio route serves nothing else. */
export async function isDesignAudio(lang: Lang, sha256: string): Promise<boolean> {
  // A line a showing kept stays playable after its version is voiced again, beside its votes.
  const rows = await readAs(
    lang,
    `select 1 from "voice_design_clip" c join "voice_design" d on d."id" = c."designId"
      where c."sha256" = $1 and d."lang" = $2
     union all
     select 1 from "voice_design_showing" s
      where s."lang" = $2 and s."samples" @> jsonb_build_array(jsonb_build_object('sha256', $1::text))
     limit 1`,
    [sha256, lang],
  );
  return rows.length > 0;
}

export type NewAnalysis = {
  lang: Lang;
  group: string;
  labels: Record<string, string>;
  result: GeminiResult;
  measurements: Record<string, Measures> | null;
  model: string;
  userId: string;
};

type AnalysisRow = Omit<Analysis, "createdAt"> & { createdAt: Date };

const ANALYSIS_SELECT = `
  select a."id", a."group", a."labels", a."result", a."measurements", a."model",
         u."name" as "createdByName", a."createdAt"
    from "voice_design_analysis" a left join "user" u on u."id" = a."createdBy"`;

const toAnalysis = (row: AnalysisRow): Analysis => ({ ...row, createdAt: row.createdAt.toISOString() });

export async function readAnalysis(lang: Lang, id: string): Promise<Analysis | null> {
  if (!isUuid(id)) return null;
  const rows = await readAs<AnalysisRow>(lang, `${ANALYSIS_SELECT} where a."id" = $1 and a."lang" = $2`, [id, lang]);
  return rows[0] ? toAnalysis(rows[0]) : null;
}

/** Whether the caller's team ran this analysis in `lang`: a foreign key alone would accept another team's. */
export async function isOwnAnalysis(lang: Lang, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  const rows = await readAs(lang, `select 1 from "voice_design_analysis" where "id" = $1 and "lang" = $2`, [id, lang]);
  return rows.length > 0;
}

export async function saveAnalysis(input: NewAnalysis): Promise<Analysis> {
  const id = await asTeamOf(input.lang, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `insert into "voice_design_analysis" ("lang", "group", "labels", "result", "measurements", "model", "createdBy")
       values ($1, $2, $3, $4, $5, $6, $7) returning "id"`,
      [
        input.lang,
        input.group,
        JSON.stringify(input.labels),
        JSON.stringify(input.result),
        input.measurements === null ? null : JSON.stringify(input.measurements),
        input.model,
        input.userId,
      ],
    );
    return rows[0].id;
  });
  const rows = await readAs<AnalysisRow>(input.lang, `${ANALYSIS_SELECT} where a."id" = $1`, [id]);
  return toAnalysis(rows[0]);
}

export async function latestAnalyses(lang: Lang): Promise<Map<string, Analysis>> {
  const rows = await readAs<AnalysisRow>(
    lang,
    `select * from (${ANALYSIS_SELECT} where a."lang" = $1) q
      order by "group", "createdAt" desc`,
    [lang],
  );
  const latest = new Map<string, Analysis>();
  for (const row of rows) if (!latest.has(row.group)) latest.set(row.group, toAnalysis(row));
  return latest;
}
