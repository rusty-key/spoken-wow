/**
 * Every kind of act the activity log records, and what each one carries.
 *
 * The table stores `detail` as jsonb (migration 0050), so this is where its shape is
 * decided. Declared as one map from kind to detail so that a writer naming a kind gets its
 * detail checked by the compiler, and a kind added here shows up as a type error in the
 * page's describer until it says how to read it.
 *
 * Browser-safe on purpose: the page's filters and rows import it too.
 *
 * Rows backfilled from the tables that came before are thinner than rows written since --
 * a lexicon change with no before or after, a text edit with no previous version -- so
 * every field a backfill could not supply is optional.
 */
import type { Game } from "@/lib/game";
import type { Lang } from "@/lib/lang";
import type { Capability } from "@/lib/permissions";
import type { Branch, Settings } from "@/lib/teams/found";

export type ApiAudit = { tokenId: string; batchId?: string };

/**
 * `apiBatchId` is not `batchId`, which already means a voice queue batch in this log. `previous`
 * is the version the edit replaced, because the version number below it may not be: a restore
 * moves the live version without writing a row.
 */
type ApiAuditDetail = { previous?: number | null; apiTokenId?: string; apiBatchId?: string };

export function auditDetail(audit: ApiAudit | undefined, previous: number | null): ApiAuditDetail {
  if (!audit) return {};
  return {
    previous,
    apiTokenId: audit.tokenId,
    ...(audit.batchId ? { apiBatchId: audit.batchId } : {}),
  };
}

type PackSubmissionDetail = { packId: string; version: string; submissionId: string };

export type ActivityDetail = {
  // Audio.
  "take.generated": {
    version: number;
    provider?: string;
    credits?: number | null;
    costUsd?: number | null;
    /** The queue batch that cut it, when the queue did. The page folds these under the batch. */
    batchId?: string;
  };
  "take.restored": { version: number; from?: number | null };
  /** A clip from a pack the team built before joining, folded under its `import.quests`. */
  "take.imported": { version: number; importId?: string };
  /** One run of a team admin importing a quests pack: `clips` it set out to send. */
  "import.quests": { importId: string; pack: string; clips: number };
  /** The site could not make the Ogg a quests pack ships for this take; `error` says why. */
  "take.encode_failed": { version: number; error: string };
  /** `groupId` when the take was one of several cleared in one click; the page folds it there. */
  "take.acked": { groupId?: string };
  "marks.cleared": { groupId: string; count: number };
  "batch.queued": { batchId: string; label?: string | null; count: number; apiTokenId?: string };
  /** `groupId` when one Stop stopped several batches; the page folds it under that press. */
  "batch.stopped": {
    batchId?: string;
    label?: string | null;
    reason?: string | null;
    cancelled?: number;
    groupId?: string;
  };
  "queue.stopped": { groupId: string; batches: number; cancelled: number; reason?: string | null };
  "queue.paused": Record<string, never>;
  /** A voice actor's upload (migration 0062), beside the generated takes rather than one of them. */
  "recording.uploaded": { version: number; format?: string; durationSec?: number };
  "recording.removed": { version: number };
  "queue.resumed": Record<string, never>;

  // Text and pronunciation.
  "text.edited": {
    version: number;
    text?: string;
    short?: string | null;
    note?: string | null;
    variant?: number;
    origin?: string;
    /** The plain line a split by player gender stopped being current. */
    replaces?: string[];
    /** The contribution whose text this is, for a correction accepted from the game. */
    contribution?: number;
  } & ApiAuditDetail;
  "text.restored": { version: number; from?: number | null } & ApiAuditDetail;
  /** An undone first translation: the line has no current version in the language any more. */
  "text.retired": { version: number };
  "story.archived": ApiAuditDetail;
  "story.unarchived": ApiAuditDetail;
  /** Which tellers were switched on and off, each as "orc-male". */
  "story.tellers": { on: string[]; off: string[] };
  /** An admin deleted a line's text in the language, `versions` rows of it. */
  "line.deleted": { versions: number };
  /** An admin undid that delete. */
  "line.undeleted": Record<string, never>;
  /** A team's language's player words, each reader's as "name / race"; null where it has none. */
  "text.player_words": { before: string | null; after: string | null };
  "name.edited": { version: number; name?: string; note?: string | null } & ApiAuditDetail;
  "name.restored": { version: number; from?: number | null };
  "name.retired": { version: number };
  "name.observed": { version: number; name: string; contribution: number };
  "lexicon.added": { after?: string };
  "lexicon.edited": { before?: string; after?: string };
  "lexicon.removed": { before?: string };
  "override.set": { text: string; before?: string | null; contribution?: number } & ApiAuditDetail;
  "override.cleared": { before?: string | null } & ApiAuditDetail;
  "ignore.set": { reason?: string | null };
  "ignore.cleared": Record<string, never>;
  "setting.changed": { setting: string };

  // Voices.
  "voice.cloned": { voiceId?: string; sampleCount?: number | null };
  /** A voice already in the account, renamed into the slot; `from` is its name before. */
  "voice.adopted": { voiceId?: string; from?: string; silent?: boolean };
  "reference.set": { sample?: string; transcript?: string | null };
  "reference.edited": { transcript?: string | null };
  "reference.deleted": Record<string, never>;
  // Only older rows: a personal pin is not logged.
  "reference.pinned": Record<string, never>;
  "reference.unpinned": Record<string, never>;
  "sample.added": { files: string[] };
  "sample.deleted": { files: string[] };
  "sample.imported": { files: string[] };
  "sample.merged": { files: string[]; into?: string };
  "npc.resolved": {
    npcName?: string | null;
    /** For one body of an NPC split by body (migration 0075): its sex, UnitSex's 2 or 3. */
    sex?: number;
    race?: string | null;
    gender?: string | null;
    flavor?: string | null;
    doubtful?: boolean;
  };
  "npc.split": { npcName?: string | null; race?: string; sex?: number };
  "npc.body_rejected": { npcName?: string | null; race: string; sex: number };
  "npc.unsplit": { npcName?: string | null; race?: string; sex?: number };
  /** An NPC made one more speaker of a line by hand, or taken off it. Subject: the line. */
  "npc.speaker_added": { npcName?: string | null; npcType: string; npcId: number };
  "npc.speaker_removed": { npcName?: string | null; npcType: string; npcId: number };
  /** One NPC put in another's place on a line, `from` being the one taken off. */
  "npc.speaker_replaced": {
    npcName?: string | null;
    npcType: string;
    npcId: number;
    from: { npcName?: string | null; npcType: string; npcId: number };
  };
  "npc.direction": { npcName?: string | null; direction?: string | null; inLanguage?: boolean };
  "type.changed": {
    action: string;
    gender?: string | null;
    flavor?: string | null;
    voice?: string | null;
    /** For a split voice: whether the new combination took it over or it went unused. */
    existing?: string | null;
  };

  // Admin.
  "grant.added": { capability: Capability };
  "grant.removed": { capability: Capability };
  /** An invite to an address with no account; the subject is the invite id. */
  "invite.sent": { email: string; capabilities: Capability[] };
  "invite.resent": { email: string };
  "invite.revoked": { email: string };
  /** Actor: the person who accepted. The grants it gave are `grant.added`, by the inviter. */
  "invite.accepted": { email: string; capabilities: Capability[] };
  "language.toggled": { enabled: boolean };
  "language.added": { name: string };
  "team.created": { slug: string };
  "team.renamed": { name: string };
  /** Filed under no team, since the team is gone. */
  /** `langs` and `counts`, its rows by table, since any team could be deleted (migration 0124). */
  "team.deleted": {
    slug: string;
    members: { email: string; lang: Lang; capability: Capability }[];
    langs?: Lang[];
    counts?: Record<string, number>;
    /** Its open voice reports, closed: their takes went with it. */
    closedReports?: number;
  };
  /** Whether the team must keep its audio in its own bucket (docs/platform/STORAGE.md). */
  "team.own_storage": { ownStorage: boolean };
  /** Whether the team's releases skip review and its packs go unlabelled. */
  "team.official": { official: boolean };
  "team.game": { game: Game };
  /** A language handed to another team, by team slug. Only older rows: a language is no longer handed over. */
  "team.language_moved": { from: string; to: string };
  /** A team made beside the team `beside`, by slug; filed under the new team. Only older rows. */
  "team.second_in_language": { slug: string; beside: string; settings: Settings };
  /** A team joined a language that had teams; `from` is the slug of the team it started from. Filed under the new team. */
  "team.joined_language": { slug: string; from: string | null };
  /**
   * A language's voice actors split out of its plain team, `from` by slug; filed under the voice
   * actor team, the subject its slug. Counts: people moved and kept, rows moved or copied.
   */
  "team.voice_actors_moved": {
    from: string;
    moved: number;
    kept: number;
    recordings: number;
    overrides: number;
    ignores: number;
  };
  "contribution.resolved": { status: string; key?: string; correction?: boolean };
  "contribution.edited": { field: string; value?: unknown };
  "report.resolved": { status: string; category?: string };
  /** Between a language's text maintainers and its team. */
  "report.passed": { to: "text" | "audio" };

  // Releases.
  "release.started": { section: string };
  /** `awaiting_review`: a team that is not official staged it, for a site owner to review. */
  "release.finished": { section: string; state: "done" | "unchanged" | "failed" | "awaiting_review"; version?: string };
  /** A site owner's review of a team's staged release, filed under the team; the subject is the run id. */
  "release.approved": { section: string; version?: string };
  "release.rejected": { section: string; reason: string; version?: string };
  /** A site owner took a team's pack off the channel; the subject is the delist run's id. */
  "release.delisted": { section: string };

  // Community packs: every language's, the subject is the pack id.
  "pack.submitted": PackSubmissionDetail;
  "pack.approved": PackSubmissionDetail;
  "pack.rejected": PackSubmissionDetail & { reason: string };
  "pack.withdrawn": PackSubmissionDetail;
  "pack.listed": { packId: string };
  "pack.unlisted": { packId: string };
  /** `ownerId` null when the admin left the pack with nobody. */
  "pack.owner": { packId: string; ownerId: string | null };
  // Team requests: site-wide, the subject is the request id.
  "request.made": { requestId: string; lang: string; teamName: string; newLanguage: boolean };
  "request.withdrawn": { requestId: string; lang: string };
  /** `branch` is a Branch, or on older rows "hand-over" or "second-team". */
  "request.approved": { requestId: string; lang: string; slug: string; branch: Branch | "hand-over" | "second-team" };
  "request.rejected": { requestId: string; lang: string; reason?: string };

  // Accounts, through better-auth's admin plugin rather than this app's routes. Every
  // language's, so a global admin's alone to read: see `global` in store.ts.
  /** `role` as set-role received it: one role, or several joined with ", ". */
  "user.role_changed": { role: string };
  "user.banned": { banReason?: string; banExpiresIn?: number };
  "user.unbanned": Record<string, never>;
  "user.removed": Record<string, never>;
  "user.impersonated": Record<string, never>;
};

export type ActivityKind = keyof ActivityDetail;

/**
 * Rows that open onto others: `parent` is shown, every `child` carrying the same `key` in
 * its detail is left off the page and listed when the parent is opened. The page's filter
 * (store.ts), its lookup (api/activity/batch) and its rows (ActivityTable) all read this.
 *
 * `count` is the parent's detail field saying how many children it has; a batch has none,
 * because it cuts takes for as long as the queue runs, so the server counts them per range.
 */
export const FOLDS = {
  batch: { parent: "batch.queued", child: "take.generated", key: "batchId", count: null },
  marks: { parent: "marks.cleared", child: "take.acked", key: "groupId", count: "count" },
  stops: { parent: "queue.stopped", child: "batch.stopped", key: "groupId", count: "batches" },
  imports: { parent: "import.quests", child: "take.imported", key: "importId", count: "clips" },
} as const satisfies Record<
  string,
  { parent: ActivityKind; child: ActivityKind; key: string; count: string | null }
>;
export type Group = keyof typeof FOLDS;

export function isGroup(value: unknown): value is Group {
  return typeof value === "string" && Object.hasOwn(FOLDS, value);
}

export const CATEGORIES = ["audio", "text", "voices", "admin"] as const;
export type Category = (typeof CATEGORIES)[number];

export function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

/**
 * Which filter each kind falls under, by the part before the dot. Exhaustive over the
 * prefixes so that a new family of kinds has to be placed somewhere.
 */
const CATEGORY_OF: Record<string, Category> = {
  take: "audio",
  import: "audio",
  batch: "audio",
  marks: "audio",
  queue: "audio",
  recording: "audio",
  text: "text",
  story: "text",
  name: "text",
  lexicon: "text",
  override: "text",
  ignore: "text",
  setting: "text",
  voice: "voices",
  reference: "voices",
  sample: "voices",
  npc: "voices",
  grant: "admin",
  invite: "admin",
  language: "admin",
  team: "admin",
  release: "admin",
  pack: "admin",
  request: "admin",
  contribution: "admin",
  report: "admin",
  user: "admin",
};

export function categoryOf(kind: string): Category | null {
  return CATEGORY_OF[kind.split(".")[0]] ?? null;
}

/** The kind prefixes one category covers, for filtering in SQL. */
export function prefixesOf(category: Category): string[] {
  return Object.entries(CATEGORY_OF)
    .filter(([, value]) => value === category)
    .map(([prefix]) => prefix);
}
