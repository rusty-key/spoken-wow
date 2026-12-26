import { describe, expect, it } from "vitest";

import type { CorpusLine } from "@/lib/corpus";
import { search } from "@/lib/search";
import { markClients, type LineClientFacts } from "./line-client";

function line(lineId: string, questId: number | null, contributionId: number | null = null): CorpusLine {
  return {
    lineId,
    source: questId === null ? "gossip" : "accept",
    questId,
    questTitle: null,
    npcId: 1,
    npcName: "",
    npcType: "creature",
    race: "human",
    gender: "male",
    flavor: "standard",
    voice: "human-male-standard",
    playerGender: null,
    text: "Greetings.",
    originalText: "Greetings.",
    fileName: lineId,
    generatable: true,
    skipReason: null,
    contributionId,
  };
}

const facts: LineClientFacts = {
  extractedQuests: new Set([1324, 9665]),
  contributionBuilds: new Map([
    [1, ["2.5.5/63796"]],
    [2, ["1.60.1/70235"]],
    [3, ["1.15.7/62581"]],
    [4, ["3.3.5/12340"]],
    [5, [""]],
    [6, ["2.5.6/70006", "1.60.1/70938"]],
  ]),
  sentFrom: new Map([
    ["q:490", ["1.60.1"]],
    ["q:891", ["2.5.6", "1.15.9", "1.60.1"]],
    ["q:1324", ["2.5.6"]],
    ["q:8325", ["2.5.6"]],
    ["q:94237", ["1.60.1", "1.60.2"]],
    ["g:bbb", ["1.60.1"]],
  ]),
};

const clientsOf = (row: CorpusLine) => markClients([row], facts)[0].clients ?? null;

describe("markClients", () => {
  it("puts a quest in every client that sent it, whatever its id", () => {
    // Forever's quests are on both sides of TBC's.
    expect(clientsOf(line("q:490:accept", 490, 2))).toEqual(["forever"]);
    expect(clientsOf(line("q:891:accept", 891, 1))).toEqual(["era", "anniversary", "forever"]);
    expect(clientsOf(line("q:8325:accept", 8325, 1))).toEqual(["anniversary"]);
    expect(clientsOf(line("q:94237:accept", 94237, 2))).toEqual(["forever"]);
  });

  it("does not take a TBC quest as Forever's because the Wowhead import wrote its speaker", () => {
    expect(clientsOf(line("q:8325:accept", 8325, 2))).toEqual(["anniversary"]);
  });

  it("puts a quest the extract has in Era and Forever too, whatever client sent its speaker", () => {
    expect(clientsOf(line("q:1324:accept~human-male-gruff", 1324, 4))).toEqual(["era", "anniversary", "forever"]);
    expect(clientsOf(line("q:9665:complete", 9665, 1))).toEqual(["era", "forever"]);
  });

  it("puts a greeting in its speaker's client and every client that sent it", () => {
    expect(clientsOf(line("g:aaa", null))).toEqual(["era", "forever"]);
    expect(clientsOf(line("g:aaa", null, 4))).toEqual(["legacy"]);
    expect(clientsOf(line("g:aaa", null, 6))).toEqual(["anniversary", "forever"]);
    expect(clientsOf(line("g:bbb:f", null, 1))).toEqual(["anniversary", "forever"]);
  });

  it("falls back to a quest's speaker when no player has sent it, and to nothing with no build", () => {
    expect(clientsOf(line("q:78132:accept", 78132, 3))).toEqual(["era"]);
    expect(clientsOf(line("q:78133:accept", 78133, 5))).toBeNull();
    expect(clientsOf(line("g:ccc", null, 5))).toBeNull();
  });
});

describe("the client filter", () => {
  const corpus = {
    lines: markClients(
      [
        line("q:490:accept", 490, 2),
        line("q:891:accept", 891, 1),
        line("q:1324:accept", 1324),
        line("q:8325:accept", 8325, 1),
        line("g:aaa", null, 4),
        line("g:ccc", null, 5),
      ],
      facts,
    ),
  };
  const ids = (filters: Parameters<typeof search>[2]) =>
    search(corpus, new Set(), filters).lines.map((row) => row.lineId).sort();

  it("shows Era + Forever by default, and a line nothing is known of", () => {
    expect(ids({})).toEqual(["g:ccc", "q:1324:accept", "q:490:accept", "q:891:accept"]);
    expect(ids({ client: "low-effort" })).toEqual(["g:aaa", "q:8325:accept"]);
    expect(ids({ client: "all" })).toHaveLength(6);
  });

  it("shows a quest in several clients under each", () => {
    expect(ids({ client: "era" })).toEqual(["q:1324:accept", "q:891:accept"]);
    expect(ids({ client: "anniversary" })).toEqual(["q:1324:accept", "q:8325:accept", "q:891:accept"]);
  });

  it("finds any line by its id, so a report or contribution link still reaches it", () => {
    expect(ids({ line: "q:8325:accept" })).toEqual(["q:8325:accept"]);
  });
});

describe("activeFilterCount", () => {
  it("counts a client bin other than the default", async () => {
    const { activeFilterCount } = await import("@/lib/active-filters");
    expect(activeFilterCount({ client: "focus" })).toBe(0);
    expect(activeFilterCount({ client: "anniversary" })).toBe(1);
  });
});
