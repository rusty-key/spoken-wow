import { DEFAULT_GAME, type Game } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";

import type { RunProgress } from "./log";

/** Browser-safe: the panel imports it, and store.ts is server-only. */
export const RELEASE_SECTIONS = ["quests", "places", "readables", "bosses", "stories"] as const;

export type ReleaseSection = (typeof RELEASE_SECTIONS)[number];

/** Each section's name as a heading shows it. */
export const SECTION_LABELS: Record<ReleaseSection, string> = {
  quests: "Quests",
  places: "Places",
  readables: "Readables",
  bosses: "Bosses",
  stories: "Stories",
};

export function isReleaseSection(value: unknown): value is ReleaseSection {
  return typeof value === "string" && (RELEASE_SECTIONS as readonly string[]).includes(value);
}

/**
 * What a team that is not official, or whose packs carry its slug, is told when it asks to
 * release where team releases are closed (SPOKEN_TEAM_RELEASES): on production until the Manager and
 * Spoken that list a team's packs have shipped (docs/platform/TEAMS.md, *Releases*).
 */
export const TEAM_RELEASES_CLOSED =
  "Releases for your team are not open on this site yet; your takes stay on the site.";

/** The sections with a pack in `lang`. Stories are told in English, on Classic, and have none elsewhere. */
export function sectionsOf(lang: Lang, game: Game): ReleaseSection[] {
  return RELEASE_SECTIONS.filter((section) => section !== "stories" || (lang === BASE_LANG && game === DEFAULT_GAME));
}

export const RELEASE_BUMPS = ["patch", "minor", "major"] as const;

export type ReleaseBump = (typeof RELEASE_BUMPS)[number];

export function isReleaseBump(value: unknown): value is ReleaseBump {
  return typeof value === "string" && (RELEASE_BUMPS as readonly string[]).includes(value);
}

/** The Manager drops longer notes, so a longer press would reach no player. */
export const RELEASE_NOTES_MAX = 5000;

/** The notes a press sent, trimmed; null for none, and undefined when they are not text or too long. */
export function releaseNotes(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return undefined;
  const notes = value.trim();
  if (notes.length > RELEASE_NOTES_MAX) return undefined;
  return notes || null;
}

/**
 * A run waits `queued` while another is active, then runs. A staged release (a team that is not
 * official) ends `awaiting_review`; a site owner's approval makes it `approved` while its
 * promotion waits and runs, then `done`, or back to `awaiting_review` if listing it failed. It
 * may instead end `rejected`, or `superseded` by a newer staged version of the same pack.
 */
export type ReleaseState =
  | "queued"
  | "dispatching"
  | "running"
  | "awaiting_review"
  | "approved"
  | "done"
  | "unchanged"
  | "failed"
  | "rejected"
  | "superseded";

/** A release builds and publishes; a promote lists a staged release a site owner approved; a delist unlists a team's pack. */
export type ReleaseKind = "release" | "promote" | "delist";

/** The one run site-wide that holds the lock. */
export function isActive(state: ReleaseState): boolean {
  return state === "dispatching" || state === "running";
}

/** The states of a run whose job is not over: waiting its turn, or holding the lock. */
export const UNSETTLED_STATES: readonly ReleaseState[] = ["queued", "dispatching", "running"];

/** Whether its job is over: nothing the job reports changes it, though a review still may (awaiting_review, approved). */
export function isSettled(state: ReleaseState): boolean {
  return !UNSETTLED_STATES.includes(state);
}

/** What the panel draws of a run of the team. */
export type RunView = {
  id?: string;
  section: ReleaseSection;
  lang: Lang;
  state: ReleaseState;
  kind?: ReleaseKind;
  own: true;
  githubUrl?: string | null;
  step?: string | null;
  error?: string | null;
  /** The version it released. */
  version?: string | null;
  /** The end of the output, for a run this machine ran. */
  log?: string | null;
  /** The output was longer than `log`, which is its end. */
  logCut?: boolean;
  hasPackDiff?: boolean;
  /** ISO times: when it was pressed, and when it settled. */
  startedAt?: string;
  finishedAt?: string | null;
  /** Who pressed it, by name; null when they have none, or their account is gone. */
  by?: string | null;
  /** A site owner's reason for not approving it. */
  reviewNote?: string | null;
};

/** One line whose audio went live since the section's last release. */
export type PendingChange = {
  file: string;
  lineId: string | null;
  version: number;
  /** ISO: when it went live. */
  at: string;
  /** Who cut it, to filter by; `by` is their name, null when they have none or are gone. */
  byId: string | null;
  by: string | null;
  /** A newly cut take, or an older version put back. */
  kind: "new" | "restored";
  /** What the line belongs to and says, in the language; null before it has a text row. */
  title: string | null;
  text: string | null;
  /** The version live now where it is not `version`: a staged one's line recut since. */
  current?: number | null;
};

export type PendingView = {
  /** ISO start of the run this counts from; null when nothing was released from here yet. */
  since: string | null;
  count: number;
  /** Of `count`, the older versions put back; the rest are new takes. */
  restored: number;
  /**
   * Lines whose text, name or ignore changed with no new audio, which the release also sends:
   * a correction to a quest's title ships in the lookup, not in a take.
   */
  textChanges: number;
  /** The team's pack icon differs from the one players have. */
  icon: boolean;
  /** Who made the changes, most first; a null name has none, or is an account since deleted. */
  people: { id: string | null; name: string | null; count: number }[];
  /** The newest of them, up to a limit. */
  changes: PendingChange[];
};

/** A team, as the review page names it. */
export type ReviewTeam = { id: string; slug: string; name: string };

/** A team's staged version waiting for a site owner, with what it changes as the team counts it. */
export type WaitingVersion = {
  id: string;
  team: ReviewTeam;
  lang: Lang;
  section: ReleaseSection;
  version: string | null;
  /** Who pressed Release, by name. */
  by: string | null;
  /** ISO: when it was pressed. */
  pressedAt: string;
  /** Why the last approval did not list it. */
  error: string | null;
  /** Approved, and its promotion has not finished. */
  approving: boolean;
  /** Its notes go live with it, so the approval covers them too. */
  notes: string | null;
  /** The team's own icon the version ships, base64 TGA; null for the default. */
  icon: string | null;
  pending: PendingView;
};

/** The release queue across every team, for the site owners' review page. */
export type ReleaseQueue = {
  /** The run that holds the lock; null when none does. */
  active: {
    id: string;
    kind: ReleaseKind;
    team: string;
    section: ReleaseSection;
    lang: Lang;
    /** ISO: when its job started. */
    startedAt: string;
    progress: RunProgress | null;
  } | null;
  /** By approved version: how many runs end before its listing starts, 0 once it is being listed. */
  ahead: Record<string, number>;
};

/** A team's pack that is on the channel: its newest approved version in a section and language. */
export type LiveTeamPack = {
  team: ReviewTeam;
  lang: Lang;
  section: ReleaseSection;
  version: string | null;
  /** ISO: when players got it. */
  releasedAt: string;
};

/** An active run that is not the viewer's to watch: another team's, or of a section they may not know of, which is null. */
export type OtherRun = { own: false; section: ReleaseSection | null; lang: Lang; state: ReleaseState };

export type ReleaseView = {
  active: RunView | OtherRun | null;
  recent: RunView[];
  /**
   * Per section, its newest run that released, however far back: what players have, as far as
   * the site knows. `recent` is only the latest few runs of every section together.
   */
  released: Record<string, RunView>;
  /**
   * Whether releases run on this machine. Only then may a press choose patch, minor or major (one
   * dispatched to GitHub Actions takes no bump, so offering one would be a choice ignored), and a
   * press while another release runs waits its turn rather than being refused.
   */
  onDroplet: boolean;
  /** Per section the viewer may release: what it would send that players do not have yet. */
  pending: Partial<Record<ReleaseSection, PendingView>>;
};
