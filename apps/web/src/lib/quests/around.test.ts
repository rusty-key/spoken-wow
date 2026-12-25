/**
 * corpusAround against corpus(): an address's lines read alone must be the very rows the whole
 * corpus resolves it to, or the report page shows a reporter a different line from the one
 * triage sees. Against a real Postgres with the corpus imported, because the scoping is SQL.
 *
 * Needs DATABASE_URL, migrations applied and the corpus imported:
 *   deploy/web/bin/migrate.sh "$PWD/apps/web" && make quests-import-corpus
 */
import { afterAll, describe, expect, it } from "vitest";

import type { CorpusLine } from "@/lib/corpus";
import type { Target } from "@/lib/reports/target";

const { closeDb } = await import("@/lib/db");
const { corpus } = await import("./catalogue");
const { addressCorpus, resolveTarget } = await import("@/lib/reports/target");

afterAll(closeDb);

// A spread of addresses, so quests, creatures and objects all come up.
function sample(lines: CorpusLine[]): Target[] {
  const quests = new Map<string, Target>();
  const speakers = new Map<string, Target>();
  for (const line of lines) {
    if (line.questId !== null && (line.source === "accept" || line.source === "progress" || line.source === "complete")) {
      quests.set(`${line.questId}/${line.source}`, { kind: "quest", questId: line.questId, event: line.source });
    }
    speakers.set(
      `${line.npcType}/${line.npcId}`,
      line.npcType === "gameobject" ? { kind: "object", objectId: line.npcId } : { kind: "npc", npcId: line.npcId },
    );
  }
  const every = <T,>(values: T[], step: number) => values.filter((_, i) => i % step === 0);
  return [...every([...quests.values()], 300), ...every([...speakers.values()], 100)];
}

describe.each(["enUS", "koKR"] as const)("%s", { timeout: 60_000 }, (lang) => {
  it("resolves each address to the rows the whole corpus resolves it to", async () => {
    const whole = await corpus(lang);
    const targets = sample(whole.lines);
    expect(targets.length).toBeGreaterThan(20);
    for (const target of targets) {
      const alone = await resolveTarget(target, await addressCorpus(target, lang));
      expect(alone, JSON.stringify(target)).toEqual(await resolveTarget(target, whole));
    }
  });

  it("resolves an address that names nothing to nothing", async () => {
    const target: Target = { kind: "quest", questId: 999_999_999, event: "accept" };
    expect(await resolveTarget(target, await addressCorpus(target, lang))).toEqual([]);
  });
});
