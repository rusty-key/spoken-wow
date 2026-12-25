/**
 * Which game clients a quest line is in. One quest is in one or several of them, and its id says
 * nothing of which: Forever's are both below and above TBC's.
 *
 * The site voices Era and Forever (FOCUS_FAMILIES, lib/contributions/client.ts). Lines only other
 * clients have are kept, but the explorer, a queued batch and the Missing audio ranking leave them
 * out unless a `client` filter asks for them.
 *
 *   * What the Classic extract (vmangos) has is in Era and Forever, which both carry that world.
 *   * A quest is also in every client a player sent it from, in any language (line_client).
 *   * A greeting is one row per speaker: in its speaker's client, and in every client a player
 *     sent the greeting from.
 *   * With nothing to go by, a line stays in view, or nobody would see it to put it right.
 *
 * Derived when the catalogue is built, because four accept paths and every edit write a line.
 * Node-free, so the tests need no database; lib/quests/catalogue.ts loads the facts.
 */
import type { CorpusLine } from "@/lib/corpus";
import {
  CLIENT_FAMILIES, clientOf, matchesClients, type ClientFamily, type ClientFilter,
} from "@/lib/contributions/client";
import { baseLineId, lineClientSubject } from "@/lib/contributions/naming";

const EXTRACT_FAMILIES: readonly ClientFamily[] = ["era", "forever"];

export type LineClientFacts = {
  /** Every quest id the Classic extract has a row for, in any language. */
  extractedQuests: ReadonlySet<number>;
  /** Each contribution's `build`, by contribution id. */
  contributionBuilds: ReadonlyMap<number, string>;
  /** The client versions players sent each quest or greeting from, by subjectOfLine. */
  sentFrom: ReadonlyMap<string, readonly string[]>;
};

export function subjectOfLine({ questId, lineId }: Pick<CorpusLine, "lineId" | "questId">): string {
  return questId === null ? lineClientSubject({ questId, lineId: baseLineId(lineId) }) : lineClientSubject({ questId });
}

function clientsOf(line: CorpusLine, facts: LineClientFacts): ClientFamily[] {
  const { questId, contributionId } = line;
  const found = new Set<ClientFamily>();
  const add = (build: string | undefined) => {
    const client = clientOf(build);
    if (client.version !== null) found.add(client.family);
  };
  const extracted = questId === null ? contributionId == null : facts.extractedQuests.has(questId);
  if (extracted) for (const family of EXTRACT_FAMILIES) found.add(family);
  for (const version of facts.sentFrom.get(subjectOfLine(line)) ?? []) add(version);
  // A quest's own reports outrank its speaker's: the Wowhead import calls every page Forever's.
  if (contributionId != null && (questId === null || found.size === 0)) add(facts.contributionBuilds.get(contributionId));
  return CLIENT_FAMILIES.filter((family) => found.has(family));
}

/** Sets every row's `clients`, in place: the rows are the catalogue build's own. */
export function markClients(lines: CorpusLine[], facts: LineClientFacts): CorpusLine[] {
  // One array per combination, not per row: a catalogue is tens of thousands of rows a language.
  const shared = new Map<string, readonly ClientFamily[]>();
  for (const line of lines) {
    const clients = clientsOf(line, facts);
    if (clients.length === 0) continue;
    const key = clients.join();
    if (!shared.has(key)) shared.set(key, clients);
    line.clients = shared.get(key);
  }
  return lines;
}

export function lineMatchesClient(line: Pick<CorpusLine, "clients">, filter: ClientFilter): boolean {
  return matchesClients(line.clients ?? [], filter);
}
