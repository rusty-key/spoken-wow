/** The browser's half of viewing a team, which the page's address names. */
// Type-only, so viewing.ts's server-only guard never reaches the bundle.
import type { TeamChoice, ViewedTeam } from "./viewing";

/** What an explorer page hands its explorer: the teams to pick between, the one playing, the default's slug. */
export type TeamView = { teams: TeamChoice[]; viewed: ViewedTeam | null; home: string | null };

/** No view (one team in the language, or none) is the visitor's own. */
export function isOwn(viewed: ViewedTeam | null): boolean {
  return viewed === null || viewed.own;
}

/**
 * An explorer's React key: a new view starts from a fresh explorer. The router keeps the old
 * one's state across the switch, so its rows, selection and late refreshes would otherwise
 * carry one team's lines into the other's view.
 */
export function viewKey({ viewed }: TeamView): string {
  return viewed === null ? "own" : `${viewed.team}:${viewed.own}`;
}
