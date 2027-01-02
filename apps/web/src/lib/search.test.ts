import { describe, expect, it } from "vitest";

import { audioRelPath } from "./audio";
import { variantFileName, variantLineId } from "./contributions/naming";
import { npcKey } from "./corpus";
import { hasEveryVoice } from "./generation/needed-voice";
import { spokenHash } from "./generation/spoken-hash";
import { corpus as catalogue } from "./quests/catalogue";
import { batchPlan, matchingLines, search } from "./search";
import { isVoiceable } from "./text-gate";
import { madeByOf } from "./takes/made-by";
import { isModelVoice } from "./voices/voices";

const corpus = await catalogue();
/**
 * What the explorer means by "has audio" is a live take row, read per request and passed
 * in. These tests are about the pure search, so they hand it an empty set -- the same
 * shape, and the one that needs no database.
 */
const store = new Set<string>();
const find = (options: Parameters<typeof search>[2]) => search(corpus, store, options);
/**
 * The whole result rather than a page, for assertions about the match set itself.
 */
const all = (options: Parameters<typeof search>[2] = {}) =>
  find({ ...options, limit: 50_000 }).lines;

const npcKeys = (lines: { npcType: "creature" | "gameobject" | "item"; npcId: number }[]) =>
  [...new Set(lines.map(npcKey))].sort();

describe("search by npc", () => {
  it("finds an npc by name, case-insensitively", () => {
    const result = find({ q: "dughan", filter: "npc", limit: 50_000 });
    expect(npcKeys(result.lines)).toEqual(["creature:240"]);
    expect(result.total).toBe(28);
  });

  it("finds the same npc by id", () => {
    const byId = find({ q: "240", filter: "npc", limit: 50_000 });
    expect(npcKeys(byId.lines)).toEqual(["creature:240"]);
    expect(byId.total).toBe(find({ q: "dughan", filter: "npc" }).total);
  });

  it("matches on a substring, not just a prefix", () => {
    expect(all({ q: "MARSHAL", filter: "npc" }).some((l) => l.npcId === 240)).toBe(true);
  });

  it("is widened by 'any', which also reads what other npcs say about them", () => {
    // The scope dropdown exists for exactly this: "dughan" unscoped now brings in lines that
    // merely mention him, which is usually welcome and occasionally not.
    expect(all({ q: "dughan" }).length).toBeGreaterThan(all({ q: "dughan", filter: "npc" }).length);
  });
});

describe("search by quest", () => {
  it("finds every giver of a quest id", () => {
    // Quest 123 "The Collector" is accepted from an item and turned in to an NPC - the
    // case the old data-module format could not express.
    expect(npcKeys(all({ q: "123", filter: "quest" }))).toEqual(["creature:240", "item:1307"]);
  });

  it("finds a quest by title", () => {
    expect(npcKeys(all({ q: "The Collector", filter: "quest" }))).toEqual([
      "creature:240",
      "item:1307",
    ]);
  });
});

describe("search by line text", () => {
  // A phrase from one line of Marshal Dughan's, and from nothing else in the corpus. His
  // name is what makes it a real test of scoping: an npc-scoped search still finds his
  // other lines by name, so only a phrase absent from every name can prove text is read.
  const phrase = "murlocs are true";

  it("finds a line by what it says", () => {
    const lines = all({ q: phrase, filter: "text" });
    expect(lines.map((l) => l.lineId)).toEqual(["q:35:accept"]);
  });

  it("is included in 'any'", () => {
    expect(all({ q: phrase }).map((l) => l.lineId)).toEqual(["q:35:accept"]);
  });

  it("is not read by the npc or quest filters", () => {
    expect(all({ q: phrase, filter: "npc" })).toEqual([]);
    expect(all({ q: phrase, filter: "quest" })).toEqual([]);
  });

  it("treats a number as a substring rather than an id", () => {
    // The id branch is what "any" uses for a bare number, and it is deliberately not shared:
    // scoped to text, "12" means the characters, not quest 12.
    const lines = all({ q: "12", filter: "text" });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.text.includes("12"))).toBe(true);
  });
});

describe("filter scoping", () => {
  it("'npc' does not match a quest id", () => {
    // No creature has id 123, so an npc-scoped search must come back empty.
    expect(all({ q: "123", filter: "npc" })).toEqual([]);
  });

  it("'any' matches either side", () => {
    expect(npcKeys(all({ q: "123" })).length).toBe(2);
    expect(all({ q: "240" }).some((l) => l.npcId === 240)).toBe(true);
  });
});

describe("field filters", () => {
  it("narrows to a race", () => {
    const lines = all({ race: "tauren" });
    expect(lines).toHaveLength(2181);
    expect(lines.every((l) => l.race === "tauren")).toBe(true);
  });

  it("intersects rather than widening", () => {
    const both = all({ race: "tauren", gender: "female" });
    expect(both).toHaveLength(674);
    expect(both.length).toBeLessThan(all({ race: "tauren" }).length);
    expect(both.every((l) => l.race === "tauren" && l.gender === "female")).toBe(true);
  });

  it("filters by voice, source and entity type", () => {
    // A voice is race-gender-flavor, so it narrows within the pair rather than matching it:
    // tauren-female speaks with three different voices.
    expect(all({ voice: "tauren-female-shaman" })).toHaveLength(196);
    expect(all({ voice: "tauren-female-shaman" }).every((l) => l.race === "tauren")).toBe(true);
    // A flavor cuts across races - three of them have a shaman voice - so it narrows on its
    // own axis rather than standing in for a voice.
    expect(all({ flavor: "shaman" })).toHaveLength(867);
    expect(all({ flavor: "shaman", race: "tauren" })).toHaveLength(486);
    expect(all({ source: ["gossip"] }).every((l) => l.source === "gossip")).toBe(true);
    expect(all({ npcType: "item" }).every((l) => l.npcType === "item")).toBe(true);
  });

  it("takes several sources at once, as lines of any of them", () => {
    const both = all({ source: ["accept", "gossip"] });
    expect(both).toHaveLength(all({ source: ["accept"] }).length + all({ source: ["gossip"] }).length);
    expect(new Set(both.map((l) => l.source))).toEqual(new Set(["accept", "gossip"]));
  });

  it("combines with a query", () => {
    const lines = all({ q: "dughan", filter: "npc", source: ["gossip"] });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.npcId === 240 && l.source === "gossip")).toBe(true);
  });

  it("marks narrated lines voiceable even though the corpus gave up on them", () => {
    // The trap this pins: `generatable` is baked into the corpus and stays false for these
    // lines forever, because voicing them needed no corpus rebuild. Anything asking "can this
    // be generated?" must read `voiceable`. Reading the stale flag once disabled the
    // Regenerate button on precisely the lines the narrator exists for.
    const narrated = all({ narration: true });
    expect(narrated.length).toBeGreaterThan(0);
    expect(narrated.some((l) => !l.generatable)).toBe(true);
    // A model slot has no voice to read the NPC's words in yet, narrator or not.
    expect(narrated.every((l) => l.voiceable || isModelVoice(l.voice))).toBe(true);
  });

  it("narrows to lines a narrator would read", () => {
    const lines = all({ narration: true });
    expect(lines.length).toBeGreaterThan(0);
    // Every one still carries its brackets, and none is a bare lowercase sound: <hic> is the
    // NPC hiccuping, not the game narrating, so it is not narration.
    expect(lines.every((l) => /<[A-Z][^<>]*>/.test(l.text))).toBe(true);
    expect(lines.some((l) => l.text.includes("<hic>"))).toBe(false);
  });

  it("leaves out every line only the narrator reads, and nothing else", () => {
    const kept = all({ noNarrator: true });
    // The corpus carries no voice markers, so a line has an NPC's words when it has words
    // outside its stage directions and is not the narrator's.
    const npcWords = (l: { voice: string; text: string }) =>
      l.voice !== "narrator-male" && l.text.replace(/<[A-Z][^<>]*>/g, "").trim() !== "";
    expect(all().some((l) => l.voice === "narrator-male")).toBe(true);
    expect(kept).toHaveLength(all().filter(npcWords).length);
    expect(kept.every(npcWords)).toBe(true);
  });

  it("keeps an NPC's line with a stage direction in it", () => {
    // "Has narration" is about the line's text; the narrator reading a direction inside an
    // NPC's line does not make it the narrator's line.
    const kept = all({ noNarrator: true, narration: true });
    expect(kept.length).toBeGreaterThan(0);
    expect(kept).toHaveLength(
      all({ narration: true }).filter((l) => l.voice !== "narrator-male" && l.text.replace(/<[A-Z][^<>]*>/g, "").trim() !== "").length,
    );
  });

  it("narrows to progress text by source", () => {
    const lines = all({ source: ["progress"] });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines).toHaveLength(corpus.lines.filter((l) => l.source === "progress").length);
    expect(lines.every((l) => l.source === "progress")).toBe(true);
  });
});

describe("follow-up lines", () => {
  it("are in the default view", () => {
    const lines = all().filter((l) => l.source === "followup");
    expect(lines.length).toBeGreaterThan(0);
  });

  it("narrow by source, and are voiceable lines with a quest and a speaker", () => {
    const lines = all({ source: ["followup"] });
    expect(lines).toHaveLength(corpus.lines.filter((l) => l.source === "followup").length);
    expect(lines.every((l) => l.source === "followup")).toBe(true);
    // What the row draws: the quest it follows and the NPC who says it. A null quest would
    // leave the quest column a dash and the row with no context at all.
    expect(lines.every((l) => l.questId !== null && l.npcId > 0)).toBe(true);
    expect(lines.every((l) => l.lineId.startsWith("f:"))).toBe(true);
  });

  it("come back when narrowing to the quest they follow", () => {
    // Narrowing a row to its quest is a quest-id search; a follow-up line belongs in that
    // answer beside the quest's own dialog.
    const sample = all({ source: ["followup"] })[0];
    const lines = all({ q: String(sample.questId), filter: "quest" });
    expect(lines.some((l) => l.source === "followup")).toBe(true);
    expect(lines.some((l) => l.source !== "followup")).toBe(true);
  });
});

describe("gaps", () => {
  it("state missing includes a line that cannot be voiced, so its cause can be found", () => {
    const broken = corpus.lines.find((l) => l.skipReason === "invalid-chars" && l.text.includes("$"))!;
    expect(isVoiceable(broken, broken.text)).toBe(false);
    const missing = matchingLines(corpus, store, { state: "missing", line: broken.lineId });
    expect(missing.map((l) => l.lineId)).toEqual([broken.lineId]);
    expect(batchPlan(missing).jobs).toEqual([]);
  });

  it("counts progress text with no audio as a gap", () => {
    const progress = corpus.lines.find((l) => l.source === "progress" && l.generatable)!;
    expect(progress.skipReason).toBeNull();
    expect(matchingLines(corpus, store, { state: "missing", line: progress.lineId })).toHaveLength(1);
  });

  it("state untranslated returns the lines with no text in the language, which missing leaves out", () => {
    const [first, ...rest] = corpus.lines;
    const translated = { ...corpus, lines: [{ ...first, skipReason: "untranslated" as const }, ...rest] };
    const found = search(translated, new Set(), { state: "untranslated" });
    expect(found.lines.map((line) => line.lineId)).toEqual([first.lineId]);
    expect(found.counts.untranslated).toBe(1);
    const missing = matchingLines(translated, new Set(), { state: "missing" });
    expect(missing.some((line) => line.lineId === first.lineId)).toBe(false);
  });

  it("state missing returns only lines with no audio", () => {
    const lines = all({ state: "missing" });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => !l.hasAudio)).toBe(true);
  });
});

describe("annotation", () => {
  it("gives each line its audio path and presence", () => {
    const line = all({ q: "dughan", filter: "npc" }).find((l) => l.lineId === "q:123:complete")!;
    expect(line.audioPath).toBe("quests/123-complete.mp3");
    expect(line.hasAudio).toBe(store.has(line.audioPath));
  });
});

describe("paging", () => {
  it("reports the whole match set, not the page", () => {
    const page = find({});
    expect(page.lines).toHaveLength(50);
    expect(page.total).toBe(corpus.lines.length);
  });

  it("does not repeat or skip a line between pages", () => {
    const first = find({ limit: 50, offset: 0 }).lines;
    const second = find({ limit: 50, offset: 50 }).lines;
    const straight = find({ limit: 100, offset: 0 }).lines;

    expect([...first, ...second].map((l) => l.key)).toEqual(straight.map((l) => l.key));
  });

  it("keeps the total stable across pages", () => {
    expect(find({ offset: 0 }).total).toBe(find({ offset: 500 }).total);
  });

  it("ends with a short page rather than an empty one", () => {
    const last = Math.floor((corpus.lines.length - 1) / 50) * 50;
    const page = find({ offset: last });
    expect(page.lines.length).toBeGreaterThan(0);
    expect(page.lines.length).toBeLessThanOrEqual(50);
    expect(find({ offset: last + 50 }).lines).toEqual([]);
  });

  it("orders deterministically, or paging would drop lines", () => {
    expect(find({ offset: 300 }).lines.map((l) => l.key)).toEqual(
      find({ offset: 300 }).lines.map((l) => l.key),
    );
  });

  it("keeps an npc's lines together", () => {
    const lines = all({ q: "dughan", filter: "npc" });
    expect(lines.map((l) => l.npcName)).toEqual(Array(lines.length).fill("Marshal Dughan"));
    // Gossip has no quest and sorts after every quest that does.
    const firstGossip = lines.findIndex((l) => l.questId === null);
    expect(lines.slice(firstGossip).every((l) => l.questId === null)).toBe(true);
  });
});

describe("row keys", () => {
  it("are unique across the entire corpus", () => {
    const keys = all();
    expect(keys).toHaveLength(corpus.lines.length);
    expect(new Set(keys.map((l) => l.key)).size).toBe(keys.length);
  });

  it("survive what no field can distinguish", () => {
    // Why the key is positional. Both of these are true of the committed corpus, and either
    // one alone would collide a flat list: gossip lineIds are a hash of the text and are
    // shared by every NPC of that race and gender saying it, and 141 quest lines share an
    // NPC, a quest, a source and an mp3 with another line whose text differs.
    const lineIds = corpus.lines.map((l) => l.lineId);
    expect(new Set(lineIds).size).toBeLessThan(lineIds.length);

    const composite = corpus.lines.map((l) => `${npcKey(l)}/${l.questId}/${l.lineId}`);
    expect(new Set(composite).size).toBeLessThan(composite.length);
  });

  it("keep separate entity types apart", () => {
    // creature 68 is a Stormwind City Guard, gameobject 68 is a Wanted Poster
    const keys = npcKeys(all({ q: "68", filter: "npc" }));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("batch jobs", () => {
  it("drops lines the generator never voices", () => {
    const jobs = batchPlan(matchingLines(corpus, store, { q: "dughan" })).jobs;
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((job) => job.characters > 0)).toBe(true);
  });

  it("generates a shared file once", () => {
    const jobs = batchPlan(corpus.lines).jobs;
    expect(new Set(jobs.map((j) => j.audioPath)).size).toBe(jobs.length);
    expect(jobs.length).toBeLessThan(corpus.lines.filter((l) => l.generatable).length);
  });

  it("accounts for every matched line that is not a job", () => {
    const { jobs, skipped } = batchPlan(corpus.lines);
    const total = Object.values(skipped).reduce((sum, count) => sum + count, 0);
    expect(jobs.length + total).toBe(corpus.lines.length);
    expect(skipped["shared-file"]).toBeGreaterThan(0);
  });
});

/**
 * Overrides come from Postgres, so search takes them as a context rather than reading them
 * - which is what lets these run against the real corpus and no database.
 */
describe("overrides", () => {
  /** An override is keyed on the audio file, because one mp3 is spoken by many NPCs. */
  const rewrite = (file: string, text: string) => ({
    overrides: new Map([[file, { file, lineId: "", text, updatedAt: "", updatedBy: null }]]),
  });

  it("says when the original has changed since the override was saved", () => {
    const file = "quests/123-complete.mp3";
    const flagged = (originalHash: string | null) =>
      search(
        corpus,
        store,
        { limit: 50_000 },
        { overrides: new Map([[file, { file, lineId: "", text: "x", updatedAt: "", updatedBy: null, originalHash }]]) },
      ).lines.find((line) => line.audioPath === file)?.driftedOverride !== null;
    const text = corpus.lines.find((line) => audioRelPath(line) === file)!.text;

    expect(flagged(spokenHash(text))).toBe(false);
    expect(flagged(spokenHash(`${text} changed`))).toBe(true);
    expect(flagged(null)).toBe(false);
  });

  describe("where keeping a drifted override saves", () => {
    const plain = corpus.lines.find((l) => l.source === "accept")!;
    const crow = {
      ...plain,
      voice: "crow",
      lineId: variantLineId(plain.lineId, "crow"),
      fileName: variantFileName(plain.fileName, "crow"),
    };
    const owner = audioRelPath(plain);
    const override = { file: owner, lineId: plain.lineId, text: "x", updatedAt: "", updatedBy: null, originalHash: "old" };
    const keptAt = (lines: (typeof plain)[]) =>
      search({ lines }, store, { limit: 10 }, { overrides: new Map([[owner, override]]) }).lines.find(
        (line) => line.audioPath === audioRelPath(crow),
      )?.driftedOverride?.file;

    it("is the line's file, whose override a voice's row inherits", () => {
      expect(keptAt([plain, crow])).toBe(owner);
    });

    it("is the row's own once no line names that file", () => {
      expect(keptAt([crow])).toBe(audioRelPath(crow));
    });
  });

  it("narrows to audio the current text would no longer produce", () => {
    const file = "quests/123-complete.mp3";
    const context = { ...rewrite(file, "anything"), stale: new Set([file]) };

    const found = matchingLines(corpus, store, { state: "stale" }, context);
    expect(found.map((l) => l.lineId)).toEqual(["q:123:complete"]);
  });

  it("counts as current only voiced audio outside the stale set", () => {
    const [fresh, outdated] = corpus.lines
      .filter((l) => l.generatable)
      .slice(0, 2)
      .map(audioRelPath);
    const voiced = new Set([fresh, outdated]);
    const context = { ...rewrite(outdated, "anything"), stale: new Set([outdated]) };

    const found = matchingLines(corpus, voiced, { state: "current" }, context);
    expect(new Set(found.map(audioRelPath))).toEqual(new Set([fresh]));
  });

  it("counts every state under a pressed one, so Missing does not zero Outdated", () => {
    const [fresh, outdated] = corpus.lines
      .filter((l) => l.generatable)
      .slice(0, 2)
      .map(audioRelPath);
    const voiced = new Set([fresh, outdated]);
    const context = { ...rewrite(outdated, "anything"), stale: new Set([outdated]) };

    const everything = search(corpus, voiced, {}, context);
    const missing = search(corpus, voiced, { state: "missing" }, context);

    expect(missing.counts).toEqual(everything.counts);
    expect(missing.counts).toMatchObject({ all: everything.total, stale: 1, current: 1 });
    expect(missing.total).toBe(missing.counts.missing);
  });

    it("matches nothing when staleness was never fetched, rather than everything", () => {
    // The filter costs a query and a hash per take, so it is fetched only when asked for. An
    // absent answer must not read as "every take is out of date".
    expect(matchingLines(corpus, store, { state: "stale" })).toEqual([]);
    expect(matchingLines(corpus, store, { state: "current" })).toEqual([]);
  });

  it("finds a line whose stage direction an override restored", () => {
    // The pipeline stripped 314 directions before synthesis and they were restored as
    // overrides, so the corpus text has no brackets at all. A narration filter reading
    // line.text finds none of them - which is every line most worth finding.
    const file = "quests/123-complete.mp3";
    const context = rewrite(file, "<He turns the crystal over.>\n\nA crystal fragment.");
    const found = matchingLines(corpus, store, { narration: true }, context);

    expect(found.some((l) => l.lineId === "q:123:complete")).toBe(true);
    // And without the override it is not narration, because the corpus text carries none.
    expect(
      matchingLines(corpus, store, { narration: true }).some((l) => l.lineId === "q:123:complete"),
    ).toBe(false);
  });

  it("keeps only the lines whose every voice exists under voiceReady", () => {
    const line = corpus.lines.find((l) => l.lineId === "q:123:complete")!;
    const hasVoices = (text: string, voice: string) => hasEveryVoice(text, voice, "elevenlabs", (slot) => slot === line.voice);
    const ids = (context: Parameters<typeof matchingLines>[3]) =>
      matchingLines(corpus, store, { state: "missing", voiceReady: true }, context).map((l) => l.lineId);

    const found = matchingLines(corpus, store, { state: "missing", voiceReady: true }, { overrides: new Map(), hasVoices });
    expect(found).toContain(line);
    expect(found.every((l) => l.voice === line.voice && isVoiceable(l, l.text))).toBe(true);

    // The rewrite is what would be spoken, and it needs a narrator nobody made.
    expect(ids({ ...rewrite(audioRelPath(line), "<He turns it over.> A crystal."), hasVoices })).not.toContain(line.lineId);
    // Characters nobody can speak are not ready, whatever voices exist.
    expect(ids({ ...rewrite(audioRelPath(line), "A $ crystal."), hasVoices: () => true })).not.toContain(line.lineId);
    expect(ids({ overrides: new Map() })).toEqual([]);
  });

  it("keeps a narrator line whose rewrite hands a stretch to an NPC's voice", () => {
    const line = corpus.lines.find((l) => l.voice === "narrator-male" && l.source !== "gossip")!;
    const context = rewrite(audioRelPath(line), "The box crackles. _goblin-male-zany_ Hello, friend!");
    const found = matchingLines(corpus, store, { noNarrator: true }, context);

    expect(found.some((l) => l.lineId === line.lineId)).toBe(true);
    expect(matchingLines(corpus, store, { noNarrator: true }).some((l) => l.lineId === line.lineId)).toBe(false);
  });

  it("reports the rewrite beside the corpus text rather than in place of it", () => {
    const context = rewrite("quests/123-complete.mp3", "A crystal fragment.");
    const line = search(corpus, store, { q: "123", filter: "quest", limit: 100 }, context).lines.find(
      (l) => l.lineId === "q:123:complete",
    )!;

    expect(line.override).toBe("A crystal fragment.");
    expect(line.text).not.toBe("A crystal fragment.");
  });

  it("filters to the lines someone has rewritten", () => {
    const context = rewrite("quests/123-complete.mp3", "A crystal fragment.");
    const lines = matchingLines(corpus, store, { overridden: true }, context);
    expect(lines.map((l) => l.lineId)).toEqual(["q:123:complete"]);
  });

  it("makes an invalid-chars line voiceable once the characters are gone", () => {
    // A $ token rather than a stage direction: directions are voiceable on their own now, so
    // only a template token still needs an override to rescue it.
    const broken = corpus.lines.find(
      (l) => l.skipReason === "invalid-chars" && l.text.includes("$"),
    )!;
    const file = `${broken.source === "gossip" ? "gossip" : "quests"}/${broken.fileName}.mp3`;
    const context = rewrite(file, "Thrall grunts.");

    expect(batchPlan([broken]).jobs).toEqual([]);
    const jobs = batchPlan([broken], context.overrides).jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0].characters).toBe("Thrall grunts.".length);
  });

  it("prices the text that will be sent, not the text the corpus holds", () => {
    const line = corpus.lines.find((l) => l.lineId === "q:123:complete")!;
    const context = rewrite("quests/123-complete.mp3", "short");
    expect(batchPlan([line], context.overrides).jobs[0].characters).toBe(5);
  });
});

describe("filtering by when the live take was generated", () => {
  const fileOf = (line: { source: string; fileName: string }) =>
    `${line.source === "gossip" ? "gossip" : "quests"}/${line.fileName}.mp3`;

  // Three real corpus lines with dates, and everything else with none.
  const dated = corpus.lines.slice(0, 3);
  const at = (day: string) => new Date(`${day}T12:00:00`).getTime();
  const context = {
    overrides: new Map(),
    generatedAt: new Map([
      [fileOf(dated[0]), at("2026-07-10")],
      [fileOf(dated[1]), at("2026-07-20")],
      [fileOf(dated[2]), at("2026-07-30")],
    ]),
  };

  const withDates = (filters: Parameters<typeof matchingLines>[2]) =>
    matchingLines(corpus, store, filters, context);

  it("keeps only records at or after an 'after' bound", () => {
    const files = new Set(withDates({ generatedAfter: "2026-07-20" }).map(fileOf));
    expect(files.has(fileOf(dated[1]))).toBe(true);
    expect(files.has(fileOf(dated[2]))).toBe(true);
    expect(files.has(fileOf(dated[0]))).toBe(false);
  });

  it("excludes everything with no record from an 'after', however large the corpus", () => {
    // The whole point of the rule: undated audio is old, not recent.
    const lines = withDates({ generatedAfter: "2026-07-01" });
    expect(new Set(lines.map(fileOf))).toEqual(
      new Set(dated.map(fileOf)),
    );
  });

  it("includes everything with no record in a 'before'", () => {
    const lines = withDates({ generatedBefore: "2026-07-15" });
    const files = new Set(lines.map(fileOf));
    expect(files.has(fileOf(dated[0]))).toBe(true);
    expect(files.has(fileOf(dated[2]))).toBe(false);
    // Undated lines vastly outnumber the three dated ones and all survive.
    expect(lines.length).toBeGreaterThan(1000);
  });

  it("includes the whole of the day a bound names", () => {
    // Picking the 30th off a calendar means the 30th, not midnight at its start.
    expect(
      withDates({ generatedBefore: "2026-07-30" }).map(fileOf).includes(fileOf(dated[2])),
    ).toBe(true);
    expect(
      withDates({ generatedAfter: "2026-07-30" }).map(fileOf).includes(fileOf(dated[2])),
    ).toBe(true);
  });

  it("narrows from both ends at once", () => {
    const files = new Set(
      withDates({ generatedAfter: "2026-07-15", generatedBefore: "2026-07-25" }).map(fileOf),
    );
    expect(files).toEqual(new Set([fileOf(dated[1])]));
  });

  it("ignores a bound that is not a date, rather than matching nothing", () => {
    expect(withDates({ generatedAfter: "not-a-date" }).length).toBe(
      matchingLines(corpus, store, {}, context).length,
    );
  });
});

/**
 * Ignored lines: the war-effort tallies and Blizzard's test quest. Passed in as context
 * because the decision lives in Postgres, and these run without one.
 */
describe("ignored lines", () => {
  const ignoring = (lineId: string, reason = "war-effort tally") => ({
    overrides: new Map(),
    ignores: new Map([
      [lineId, { lineId, lang: null, reason, createdAt: "2026-08-16T00:00:00.000Z", createdBy: null }],
    ]),
  });

  const TALLY = "q:8516:accept";

  it("hides an ignored line from an ordinary search", () => {
    const has = (lines: { lineId: string }[]) => lines.some((l) => l.lineId === TALLY);
    // Quest 8516 has an untouched complete line too, which must stay: this hides one line,
    // not a quest.
    expect(has(matchingLines(corpus, store, { q: "8516", filter: "quest" }, ignoring(TALLY)))).toBe(
      false,
    );
    expect(has(matchingLines(corpus, store, { q: "8516", filter: "quest" }))).toBe(true);
  });

  it("shows only the ignored lines when asked for them", () => {
    const found = matchingLines(corpus, store, { ignored: true }, ignoring(TALLY));
    expect(found.map((l) => l.lineId)).toEqual([TALLY]);
  });

  it("hides them from gap searches too, not just plain ones", () => {
    // The filter runs first on purpose: a line nobody will voice is not an answer to "what
    // is missing?" either, and counting it there is what makes a gap list unactionable.
    const context = ignoring(TALLY);
    const gaps = matchingLines(corpus, store, { state: "missing" }, context);
    expect(gaps.some((l) => l.lineId === TALLY)).toBe(false);
  });

  it("finds an ignored line by its id, with the reason on the row", () => {
    // A report about an ignored line must still resolve to it.
    const found = search(corpus, store, { line: TALLY, limit: 5 }, ignoring(TALLY));
    expect(found.lines.map((l) => [l.lineId, l.ignored])).toEqual([[TALLY, "war-effort tally"]]);
  });

  it("carries the reason onto the row, so the chip can say why", () => {
    const found = search(corpus, store, { ignored: true, limit: 5 }, ignoring(TALLY, "counter"));
    expect(found.lines[0].ignored).toBe("counter");
  });

  it("leaves every other line unignored rather than undefined", () => {
    const found = search(corpus, store, { q: "dughan", filter: "npc", limit: 5 }, ignoring(TALLY));
    expect(found.lines.every((l) => l.ignored === null)).toBe(true);
  });

  it("shows everything when the database could not be reached", () => {
    // NO_CONTEXT has no ignores at all, which must read as "unknown, show them" rather than
    // "nothing is ignored, hide nothing" - the explorer is meant to survive an outage.
    expect(
      matchingLines(corpus, store, { q: "8516", filter: "quest" }).some(
        (l) => l.lineId === TALLY,
      ),
    ).toBe(true);
  });
});

describe("search by line id", () => {
  it("selects exactly the lines carrying that id", () => {
    const sample = all({ q: "dughan", filter: "npc" })[0].lineId;
    const found = all({ line: sample });
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((l) => l.lineId === sample)).toBe(true);
  });

  it("keeps every row of a line several NPCs share", () => {
    // A gossip lineId is a hash of the text, so one id can name a dozen speakers, and the
    // explorer has to list all of them rather than the line once.
    const shared = corpus.lines.find(
      (l) => l.source === "gossip" && corpus.lines.filter((o) => o.lineId === l.lineId).length > 1,
    )!;
    const rows = all({ line: shared.lineId });
    expect(rows.length).toBeGreaterThan(1);
    expect(new Set(rows.map((l) => l.lineId))).toEqual(new Set([shared.lineId]));
  });

  it("matches nothing when no line carries the id", () => {
    // What a report about a line the corpus has since dropped resolves to. The whole
    // corpus would be the wrong answer: it reads as "here it is" for something gone.
    expect(all({ line: "q:0:nonexistent" })).toEqual([]);
  });

  describe("of a line in other voices", () => {
    const plain = corpus.lines.find((l) => l.source === "accept")!;
    const inVoice = (voice: string) => ({
      ...plain,
      voice,
      lineId: variantLineId(plain.lineId, voice),
      fileName: variantFileName(plain.fileName, voice),
    });
    const [water, ogre] = [inVoice("elemental-water"), inVoice("ogre-male-standard")];
    const ids = (lines: (typeof plain)[], options: Parameters<typeof matchingLines>[2], voiced = store) =>
      matchingLines({ lines }, voiced, options).map((l) => l.lineId);

    // A report on a line that is gone must not play another NPC's voice.
    it("finds only the row carrying the id", () => {
      expect(ids([plain, water], { line: plain.lineId })).toEqual([plain.lineId]);
      expect(ids([water, ogre], { line: water.lineId })).toEqual([water.lineId]);
      expect(ids([water, ogre], { line: plain.lineId })).toEqual([]);
    });

    it("finds every voice's row when asked for every voice", () => {
      expect(ids([water, ogre], { line: plain.lineId, everyVoice: true })).toEqual([water.lineId, ogre.lineId]);
      expect(ids([plain, water], { line: plain.lineId, everyVoice: true })).toEqual([plain.lineId, water.lineId]);
      expect(ids([plain, water], { line: water.lineId, everyVoice: true })).toEqual([plain.lineId, water.lineId]);
    });

    it("keeps the other filters when asked for every voice", () => {
      const voiced = new Set([audioRelPath(plain)]);
      expect(ids([plain, water], { line: plain.lineId, everyVoice: true, state: "missing" }, voiced)).toEqual([water.lineId]);
    });
  });
});

describe("reported lines", () => {
  const reported = (lineId: string, open: number) => ({
    overrides: new Map(),
    reports: new Map([[lineId, open]]),
  });

  it("narrows to lines carrying an open report", () => {
    const found = matchingLines(corpus, store, { reports: "open" }, reported("q:123:complete", 2));
    expect(found.map((l) => l.lineId)).toEqual(["q:123:complete"]);
  });

  it("drops a line whose reports are all resolved", () => {
    expect(matchingLines(corpus, store, { reports: "open" }, reported("q:123:complete", 0))).toEqual([]);
  });

  it("matches nothing when the counts were never fetched, rather than everything", () => {
    expect(matchingLines(corpus, store, { reports: "open" })).toEqual([]);
  });
});

describe("quest level", () => {
  const quests = [...new Set(corpus.lines.flatMap((line) => line.questId ?? []))];
  const [low, high, unknown] = quests;
  const levels = new Map([[low, 5], [high, 40]]);
  const context = { overrides: new Map(), levels };
  const questsIn = (filters: { minLevel?: number; maxLevel?: number }) =>
    new Set(matchingLines(corpus, store, filters, context).map((line) => line.questId));

  it("includes both bounds, and takes either alone", () => {
    expect(questsIn({ minLevel: 5, maxLevel: 40 })).toEqual(new Set([low, high]));
    expect(questsIn({ maxLevel: 5 })).toEqual(new Set([low]));
    expect(questsIn({ minLevel: 6 })).toEqual(new Set([high]));
  });

  it("treats a bound of 0 as a bound", () => {
    expect(questsIn({ maxLevel: 0 })).toEqual(new Set());
  });

  it("hides gossip and quests with no known level", () => {
    const found = questsIn({ minLevel: 0 });
    expect(found.has(unknown)).toBe(false);
    expect(found.has(null)).toBe(false);
  });

  it("matches nothing when the levels were never fetched, so a batch cannot widen", () => {
    expect(matchingLines(corpus, store, { maxLevel: 60 })).toEqual([]);
  });

  it("filters nothing with no bound", () => {
    expect(matchingLines(corpus, store, {}, context)).toEqual(matchingLines(corpus, store, {}));
  });
});

describe("player gender", () => {
  const [plain, male, female] = matchingLines(corpus, store, {});
  const split = {
    ...corpus,
    lines: [
      { ...plain, playerGender: null },
      { ...male, playerGender: "m" as const },
      { ...female, playerGender: "f" as const },
    ],
  };
  const heardBy = (playerGender?: "m" | "f") => new Set(matchingLines(split, store, { playerGender }).map((line) => line.lineId));

  it("keeps the chosen side and the lines heard by both", () => {
    expect(heardBy("m")).toEqual(new Set([plain.lineId, male.lineId]));
    expect(heardBy("f")).toEqual(new Set([plain.lineId, female.lineId]));
  });

  it("filters nothing when no side is chosen", () => {
    expect(heardBy()).toEqual(new Set([plain.lineId, male.lineId, female.lineId]));
  });
});

describe("broadcast id status", () => {
  const gossip = corpus.lines.filter((line) => line.source === "gossip");
  const [exact, guessed] = gossip.map((line) => line.lineId).filter((id, i, ids) => ids.indexOf(id) === i);
  const context = {
    overrides: new Map(),
    broadcast: new Map([[exact, "extract" as const], [guessed, "text" as const]]),
  };
  const ids = (found: { lineId: string }[]) => [...new Set(found.map((line) => line.lineId))];

  it("narrows gossip to how its ids were found", () => {
    expect(ids(matchingLines(corpus, store, { broadcast: "extract" }, context))).toEqual([exact]);
    expect(ids(matchingLines(corpus, store, { broadcast: "text" }, context))).toEqual([guessed]);
  });

  it("counts only gossip as having no id", () => {
    const none = matchingLines(corpus, store, { broadcast: "none" }, context);
    expect(none.every((line) => line.source === "gossip")).toBe(true);
    expect(ids(none)).not.toContain(exact);
    expect(none.length).toBe(gossip.filter((line) => line.lineId !== exact && line.lineId !== guessed).length);
  });

  it("matches nothing when the statuses were never fetched", () => {
    expect(matchingLines(corpus, store, { broadcast: "none" })).toEqual([]);
  });
});

describe("made by", () => {
  const lines = all().slice(0, 3);
  const file = (line: (typeof lines)[number]) => line.audioPath;
  const context = {
    overrides: new Map(),
    madeBy: new Map([
      [file(lines[0]), madeByOf({ provider: "fish", modelId: "s2.1-pro-free", createdBy: "u1", createdByName: "Amy", createdAt: new Date("2026-10-01T12:00:00Z") })],
      [file(lines[1]), madeByOf({ provider: "elevenlabs", modelId: "eleven_v3", createdBy: null, createdByName: null, createdAt: new Date("2026-10-01T12:00:00Z") })],
    ]),
  };

  it("narrows to the files that model or author made, and labels the rows", () => {
    const byModel = search(corpus, store, { model: "eleven:v3", limit: 50_000 }, context);
    expect(new Set(byModel.lines.map(file))).toEqual(new Set([file(lines[1])]));
    expect(byModel.lines[0].madeBy?.model).toBe("eleven:v3");
    expect(byModel.madeBy?.authors).toEqual([{ id: "u1", name: "Amy" }]);

    const byAuthor = matchingLines(corpus, store, { author: "u1" }, context);
    expect(new Set(byAuthor.map(audioRelPath))).toEqual(new Set([file(lines[0])]));
  });

  it("sends no names and no facets without the map", () => {
    const result = search(corpus, store, { limit: 5 });
    expect(result.madeBy).toBeUndefined();
    expect(result.lines.every((line) => line.madeBy === null)).toBe(true);
  });
});
