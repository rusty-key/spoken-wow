import { describe, expect, it } from "vitest";

import type { CorpusLine } from "@/lib/corpus";

import { defaultSampleLines, otherSampleLine, otherSampleLines, previewTextCandidates, sameSampleLine, sameSampleLines, sampleText, slotExamples, slotNpcs } from "./lines";

const SLOT = "orc-male-shady";

function line(lineId: string, text: string, extra: Partial<CorpusLine> = {}): CorpusLine {
  return {
    lineId,
    source: "quests",
    questId: null,
    questTitle: null,
    npcId: 1,
    npcName: "Ulathek",
    npcType: "creature",
    race: "orc",
    gender: "male",
    flavor: "shady",
    voice: SLOT,
    playerGender: null,
    text,
    originalText: text,
    fileName: lineId,
    generatable: true,
    skipReason: null,
    ...extra,
  } as CorpusLine;
}

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

describe("defaultSampleLines", () => {
  const lines = [
    line("q:1:accept", words(30)),
    line("q:2:accept", words(60)),
    line("f:1:orc-male-shady", "You dog, now I'll trap your soul!"),
    line("f:2:orc-male-shady", "Die!"),
    line("q:6:accept", `${words(10)}. ${words(90)}.`),
    line("g:a", words(10)),
    line("g:b", words(20)),
    line("g:c", words(25)),
    line("q:3:accept", `${words(80)} <He laughs.> ${words(3)}`),
    line("q:4:accept", words(90), { voice: "orc-male-guard" }),
  ];

  it("takes the longest quest text, the shortest bark worth hearing, and a middling gossip line", () => {
    expect(defaultSampleLines(lines, SLOT).map((l) => l.lineId)).toEqual(["q:2:accept", "f:1:orc-male-shady", "g:b"]);
  });

  it("weighs a line of many sentences by what it samples", () => {
    expect(defaultSampleLines(lines, SLOT).map((l) => l.lineId)).not.toContain("q:6:accept");
    const long = [line("q:1:accept", `${words(5)}. ${words(90)}.`), line("q:2:accept", `${words(20)}. ${words(5)}.`), line("g:a", words(5))];
    expect(defaultSampleLines(long, SLOT)[0].lineId).toBe("q:2:accept");
  });

  it("never picks a line with narration, or another slot's", () => {
    const ids = defaultSampleLines(lines, SLOT).map((l) => l.lineId);
    expect(ids).not.toContain("q:3:accept");
    expect(ids).not.toContain("q:4:accept");
  });

  it("fills from what the slot has when a kind is missing", () => {
    const quests = [line("q:1:accept", words(10)), line("q:2:accept", words(20)), line("q:5:accept", words(30))];
    expect(defaultSampleLines(quests, SLOT)).toHaveLength(3);
  });
});

describe("otherSampleLines", () => {
  const lines = [
    line("q:1:accept", words(30)),
    line("q:2:accept", words(60)),
    line("f:1:orc-male-shady", "You dog! Now I'll trap your soul!"),
    line("f:3:orc-male-shady", "For the Horde, and for my own pocket!"),
    line("g:a", words(10)),
    line("g:b", words(20)),
    line("q:3:accept", `${words(80)} <He laughs.> ${words(3)}`),
  ];
  const heard = ["q:2:accept", "f:1:orc-male-shady", "g:b"];

  it("takes one quest text, one bark and one gossip line that were not heard yet", () => {
    for (const roll of [0, 0.5, 0.99]) {
      expect(otherSampleLines(lines, SLOT, heard, () => roll).map((l) => l.lineId)).toEqual(["q:1:accept", "f:3:orc-male-shady", "g:a"]);
    }
  });

  it("repeats heard lines only when the slot has nothing else", () => {
    const few = [line("q:1:accept", words(30)), line("q:2:accept", words(60)), line("g:a", words(10))];
    const ids = otherSampleLines(few, SLOT, ["q:1:accept", "q:2:accept"], () => 0).map((l) => l.lineId);
    expect(ids[0]).toBe("g:a");
    expect(ids).toHaveLength(3);
  });

  it("never picks a line with narration", () => {
    expect(otherSampleLines(lines, SLOT, [], () => 0.99).map((l) => l.lineId)).not.toContain("q:3:accept");
  });
});

describe("otherSampleLine", () => {
  const lines = [
    line("q:1:accept", words(30)),
    line("q:2:accept", words(60)),
    line("f:1:orc-male-shady", "You dog! Now I'll trap your soul!"),
    line("f:3:orc-male-shady", "For the Horde, and for my own pocket!"),
    line("g:a", words(10)),
    line("g:b", words(20)),
  ];
  const heard = ["q:2:accept", "f:1:orc-male-shady", "g:b"];

  it("replaces a line with one of its kind not heard yet", () => {
    for (const roll of [0, 0.99]) {
      expect(otherSampleLine(lines, SLOT, "f:1:orc-male-shady", heard, () => roll)?.lineId).toBe("f:3:orc-male-shady");
      expect(otherSampleLine(lines, SLOT, "g:b", heard, () => roll)?.lineId).toBe("g:a");
    }
  });

  it("takes another kind when the slot has no other line of this one, and nothing when every line is heard", () => {
    const few = [line("q:1:accept", words(30)), line("g:a", words(10))];
    expect(otherSampleLine(few, SLOT, "q:1:accept", ["q:1:accept"], () => 0)?.lineId).toBe("g:a");
    expect(otherSampleLine(few, SLOT, "q:1:accept", ["q:1:accept", "g:a"], () => 0)).toBeNull();
  });
});

describe("sameSampleLine", () => {
  it("finds the line as the corpus has it now, and nothing once the corpus lost it", () => {
    const lines = [line("q:1:accept", words(30))];
    expect(sameSampleLine(lines, SLOT, "q:1:accept")?.text).toBe(words(30));
    expect(sameSampleLine(lines, SLOT, "q:9:accept")).toBeNull();
  });
});

describe("sameSampleLines", () => {
  it("keeps the order given, and tops up from the default lines where the corpus lost one", () => {
    const lines = [line("q:1:accept", words(30)), line("g:a", words(10)), line("g:b", words(20))];
    expect(sameSampleLines(lines, SLOT, ["g:a", "q:9:accept", "q:1:accept"]).map((l) => l.lineId)).toEqual(["g:a", "q:1:accept", "g:b"]);
  });

  it("is the default lines for a version never voiced", () => {
    const lines = [line("q:1:accept", words(30)), line("g:a", words(10)), line("g:b", words(20))];
    expect(sameSampleLines(lines, SLOT, [])).toEqual(defaultSampleLines(lines, SLOT));
  });
});

describe("sampleText", () => {
  it("joins short sentences until the sample reaches ten words", () => {
    expect(sampleText("  Aye. Mr. Flint said so. He would know the road.")).toBe("Aye. Mr. Flint said so. He would know the road.");
    expect(sampleText('"Run!" he said. Then he ran.')).toBe('"Run!" he said. Then he ran.');
  });

  it("picks the sentence nearest ten to fifteen words, not the first", () => {
    const good = "The road to Orgrimmar is long, and the wolves are hungry tonight.";
    expect(sampleText(`Go. ${good} ${words(40)}.`)).toBe(good);
    expect(sampleText(`${words(40)}. ${good}`)).toBe(good);
  });

  it("keeps a sentence whole, ellipses and titles included", () => {
    expect(sampleText("Wait... the road is long, friend, and Mr. Flint walks it alone.")).toBe("Wait... the road is long, friend, and Mr. Flint walks it alone.");
    expect(sampleText(words(30))).toBe(words(30));
  });
});

describe("slotNpcs", () => {
  it("names the slot's NPCs busiest first", () => {
    const lines = [line("q:1", "a", { npcName: "Snarl" }), line("q:2", "b"), line("q:3", "c")];
    expect(slotNpcs(lines, SLOT)).toEqual(["Ulathek", "Snarl"]);
  });
});

describe("previewTextCandidates", () => {
  it("offers lines of 100 to 300 characters", () => {
    const texts = previewTextCandidates([line("q:1", words(5)), line("q:2", words(30)), line("q:3", words(80))], SLOT);
    expect(texts).toEqual([words(30)]);
  });
});

describe("slotExamples", () => {
  it("names each slot's three busiest NPCs, in one pass over the corpus", () => {
    const lines = [
      ...["Grunt", "Grunt", "Grunt", "Zug", "Zug", "Mok", "Pip"].map((npcName, n) => line(`q:${n}:accept`, "Hi.", { npcName })),
      line("q:9:accept", "Hi.", { npcName: "Elsewhere", voice: "orc-female" }),
      line("q:10:accept", "Hi.", { npcName: "Muted", generatable: false }),
    ];
    const examples = slotExamples(lines, [SLOT, "orc-female", "troll-male"]);
    expect(examples.get(SLOT)).toEqual(["Grunt", "Zug", "Mok"]);
    expect(examples.get("orc-female")).toEqual(["Elsewhere"]);
    expect(examples.get("troll-male")).toEqual([]);
  });
});
