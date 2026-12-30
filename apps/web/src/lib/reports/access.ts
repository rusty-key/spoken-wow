import { requireCapability } from "@/lib/generation/authz";
import type { TeamId } from "@/lib/db";
import { DEFAULT_GAME } from "@/lib/game";
import { BASE_LANG, type Lang } from "@/lib/lang";
import { gameOf, gameOfTeam } from "@/lib/teams/store";

import { queueCapability, type Queue } from "./reports";
import { reportPlace } from "./store";

/** Whether a report is of the game the request acts in: the other game's has text maintainers of its own. */
async function inActingGame({ lang, teamId }: { lang: Lang; teamId: TeamId | null }): Promise<boolean> {
  return (teamId ? await gameOfTeam(teamId) : DEFAULT_GAME) === (await gameOf(lang));
}

/**
 * The session, or a 403, for whoever works the report's queue. A null `place` (no such id here) reaches
 * only somebody already allowed, so a member learns nothing about which ids exist.
 */
export async function requireReportQueue(id: number) {
  const found = await reportPlace(id);
  const place: { lang: Lang; queue: Queue } | null = found && (await inActingGame(found)) ? found : null;
  const guard = await requireCapability(queueCapability(place?.queue ?? "audio"), place?.lang ?? BASE_LANG);
  if (guard.denied) return { place: null, session: null, denied: guard.denied };
  return { place, session: guard.session, denied: null };
}
