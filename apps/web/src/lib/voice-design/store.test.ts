/**
 * Against the real database: the version numbers, the team a version belongs to and the order
 * of verdicts live in the schema and its row-level security.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { closeDb } = await import("@/lib/db");
const { asSystem, dropLang, dropTeam, newTeamIn, testUser, uniqueLang } = await import("@/lib/teams/testing");
const store = await import("./store");

const SHA = (n: number) => n.toString(16).padStart(64, "0");
const preview = (n: number) => ({ generatedVoiceId: `gen-${n}`, sha256: SHA(n), measures: null });

let lang: Awaited<ReturnType<typeof uniqueLang>>;
let other: Awaited<ReturnType<typeof uniqueLang>>;
let teams: string[] = [];
let user: Awaited<ReturnType<typeof testUser>>;

beforeAll(async () => {
  lang = await uniqueLang();
  other = await uniqueLang();
  teams = [await newTeamIn(lang, true), await newTeamIn(other, true)];
  user = await testUser("voice-design");
});

afterAll(async () => {
  for (const team of teams) {
    for (const table of ["voice_design_feedback_summary", "voice_design_review", "voice_design_clip", "voice_design", "voice_design_analysis"]) {
      await asSystem.query(`delete from "${table}" where "teamId" = $1`, [team]);
    }
    await dropTeam(team);
  }
  await dropLang(lang);
  await dropLang(other);
  await user.cleanup();
  await closeDb();
});

const design = (slot = "orc-male-shady") =>
  store.createDesign({
    lang,
    slot,
    prompt: "A gruff orc.",
    previewText: "x".repeat(120),
    previews: [preview(1), preview(2), preview(3)],
    analysisId: null,
    userId: user.id,
  });

describe("a design version", () => {
  it("names a picked account voice and its holder from the start", async () => {
    const picked = await store.createDesign({
      lang,
      slot: "orc-female-standard",
      prompt: "",
      previewText: "",
      previews: [],
      analysisId: null,
      analysis: { picked: true },
      voice: { voiceId: "voice-7", voiceName: "Grizzled Orc" },
      userId: user.id,
    });
    expect(picked).toMatchObject({ voiceId: "voice-7", voiceName: "Grizzled Orc", holderId: user.id, chosenPreview: null, analysis: { picked: true } });
    expect((await design("orc-female-standard")).holderId).toBeNull();
  });

  it("numbers versions per slot, one after another", async () => {
    const first = await design();
    const second = await design();
    const guard = await design("orc-male-guard");
    expect([first.version, second.version, guard.version]).toEqual([1, 2, 1]);
    expect(second.previews.map((p) => p.sha256)).toEqual([SHA(1), SHA(2), SHA(3)]);
  });

  it("never gives two designs made at once the same number", async () => {
    const made = await Promise.all([design("orc-male-standard"), design("orc-male-standard"), design("orc-male-standard")]);
    expect(made.map((d) => d.version).sort()).toEqual([1, 2, 3]);
  });

  it("keeps verdicts in order, the newest last", async () => {
    const made = await design("orc-female");
    await store.addReview(lang, made.id, {
      status: "needs-work",
      note: "sounds wise",
      bestPreview: 1,
      clips: { "sample:0": "off" },
      players: [{ verdict: "off", note: "too soft" }],
      observations: [{ by: "claude", note: "higher than the live take", fixes: ["Add 'deep'."] }],
      userId: user.id,
    });
    await store.addReview(lang, made.id, { status: "good", note: "", bestPreview: null, clips: {}, userId: user.id });
    const read = await store.readDesign(lang, made.id);
    expect(read?.reviews.map((r) => r.status)).toEqual(["needs-work", "good"]);
    expect(read?.reviews[0]).toMatchObject({ note: "sounds wise", bestPreview: 1, clips: { "sample:0": "off" }, players: [{ verdict: "off", note: "too soft" }] });
    expect(read?.reviews[0].observations).toEqual([{ by: "claude", note: "higher than the live take", fixes: ["Add 'deep'."] }]);
    expect(read?.reviews[1].players).toEqual([]);
    expect(read?.reviews[1].observations).toEqual([]);
  });

  it("records the saved voice, its samples and its deletion", async () => {
    const made = await design("orc-male-grunt");
    await store.saveVoice(lang, made.id, { chosenPreview: 2, voiceId: "v-1", voiceName: "design-orc-male-grunt-v1", holderId: user.id });
    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(9), lineId: "q:1:accept", text: "Hello.", npcName: "Grunt", characters: 6, credits: 3 },
    ], { model: "eleven_v4", settings: { stability: 0.5 } });
    await store.markVoiceDeleted(lang, made.id);
    const read = (await store.readDesign(lang, made.id))!;
    expect(read).toMatchObject({ chosenPreview: 2, voiceId: "v-1", holderId: user.id, sampleModel: "eleven_v4" });
    expect(read.voiceDeletedAt).not.toBeNull();
    expect(read.samples).toEqual([expect.objectContaining({ lineId: "q:1:accept", sha256: SHA(9) })]);
    expect(await store.isDesignAudio(lang, SHA(9))).toBe(true);
    expect(await store.isDesignAudio(other, SHA(9))).toBe(false);
  });

  it("keeps the reference text's take apart from the sample lines, one per version, gone with the voice", async () => {
    const made = await design("orc-male-shaman");
    await store.saveVoice(lang, made.id, { chosenPreview: 0, voiceId: "v-1", voiceName: "design-orc-male-shaman-v1", holderId: user.id });
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(20), text: "Lok'tar.", characters: 8, credits: 4 });
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(21), text: "Lok'tar!", characters: 8, credits: 4, clipHash: "hash-2" });
    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(22), lineId: "q:1:accept", text: "Hello.", npcName: "Shaman", characters: 6, credits: 3 },
    ], { model: "eleven_v4", settings: {} });
    const read = (await store.readDesign(lang, made.id))!;
    expect(read.referenceSample).toMatchObject({ sha256: SHA(21), text: "Lok'tar!", characters: 8, credits: 4, clipHash: "hash-2" });
    expect(read.samples.map((s) => s.sha256)).toEqual([SHA(22)]);
    expect(await store.isDesignAudio(lang, SHA(21))).toBe(true);

    await store.markVoiceDeleted(lang, made.id);
    await store.saveVoice(lang, made.id, { chosenPreview: 1, voiceId: "v-2", voiceName: "design-orc-male-shaman-v1", holderId: user.id });
    expect((await store.readDesign(lang, made.id))!.referenceSample).toBeUndefined();
  });

  it("keeps a directed take beside its line's plain take, only while the position holds the same line", async () => {
    const made = await design("orc-male-warlock");
    await store.saveVoice(lang, made.id, { chosenPreview: 0, voiceId: "v-1", voiceName: "design-orc-male-warlock-v1", holderId: user.id });
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(30), text: "Lok'tar.", characters: 8, credits: 4 });
    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(31), lineId: "q:1:accept", text: "Hello.", npcName: "Warlock", characters: 6, credits: 3 },
    ], { model: "eleven_v3", settings: {} });
    await store.replaceDirectedTake(lang, made.id, 0, { sha256: SHA(32), lineId: "q:1:accept", text: "[sly] Hello.", characters: 12, credits: 6 });
    await store.replaceDirectedTake(lang, made.id, 0, { sha256: SHA(33), lineId: "q:1:accept", text: "[sly] Hello...", characters: 14, credits: 7 });
    await store.replaceDirectedTake(lang, made.id, "reference", { sha256: SHA(34), lineId: null, text: "[growls] Lok'tar.", characters: 17, credits: 8 });

    let read = (await store.readDesign(lang, made.id))!;
    expect(read.samples).toEqual([expect.objectContaining({ sha256: SHA(31), directed: expect.objectContaining({ sha256: SHA(33), text: "[sly] Hello..." }) })]);
    expect(read.referenceSample).toMatchObject({ sha256: SHA(30), directed: { sha256: SHA(34), text: "[growls] Lok'tar." } });
    expect(await store.isDesignAudio(lang, SHA(33))).toBe(true);

    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(35), lineId: "q:2:accept", text: "Begone.", npcName: "Warlock", characters: 7, credits: 3 },
    ], { model: "eleven_v3", settings: {} });
    read = (await store.readDesign(lang, made.id))!;
    expect(read.samples[0].directed).toBeUndefined();

    // The same line voiced with other words, and the reference text voiced again with a direction.
    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(37), lineId: "q:1:accept", text: "[weary] Hello there.", npcName: "Warlock", characters: 20, credits: 9 },
    ], { model: "eleven_v3", settings: {} });
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(38), text: "[gruff] Lok'tar ogar.", characters: 21, credits: 9 });
    read = (await store.readDesign(lang, made.id))!;
    expect(read.samples[0].directed).toBeUndefined();
    expect(read.referenceSample?.directed).toBeUndefined();

    // Other tags on the same words still hold the directed take.
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(39), text: "[gruff] Lok'tar!", characters: 16, credits: 8 });
    expect((await store.readDesign(lang, made.id))!.referenceSample?.directed).toMatchObject({ sha256: SHA(34) });

    await store.markVoiceDeleted(lang, made.id);
    await store.saveVoice(lang, made.id, { chosenPreview: 1, voiceId: "v-2", voiceName: "design-orc-male-warlock-v1", holderId: user.id });
    await store.replaceReferenceSample(lang, made.id, { sha256: SHA(36), text: "Lok'tar.", characters: 8, credits: 4 });
    expect((await store.readDesign(lang, made.id))!.referenceSample?.directed).toBeUndefined();
  });

  it("removes one verdict, and only from its own version", async () => {
    const made = await design("orc-female-old");
    const elsewhere = await design("orc-female-young");
    await store.addReview(lang, made.id, { status: "needs-work", note: "by mistake", bestPreview: null, clips: {}, userId: user.id });
    await store.addReview(lang, made.id, { status: "good", note: "", bestPreview: null, clips: {}, userId: user.id });
    const [mistake] = (await store.readDesign(lang, made.id))!.reviews;
    expect(await store.removeReview(lang, elsewhere.id, mistake.id)).toBe(false);
    expect(await store.removeReview(other, made.id, mistake.id)).toBe(false);
    expect(await store.removeReview(lang, made.id, mistake.id)).toBe(true);
    expect((await store.readDesign(lang, made.id))!.reviews.map((r) => r.status)).toEqual(["good"]);
  });

  it("saves a deleted voice again from another preview, without the old voice's lines", async () => {
    const made = await design("orc-male-peon");
    await store.saveVoice(lang, made.id, { chosenPreview: 0, voiceId: "v-1", voiceName: "design-orc-male-peon-v1", holderId: user.id });
    await store.replaceSamples(lang, made.id, [
      { position: 0, sha256: SHA(8), lineId: "q:1:accept", text: "Hello.", npcName: "Peon", characters: 6, credits: 3 },
    ], { model: "eleven_v4", settings: {} });
    await store.markVoiceDeleted(lang, made.id);
    await store.saveVoice(lang, made.id, { chosenPreview: 1, voiceId: "v-2", voiceName: "design-orc-male-peon-v1", holderId: user.id });
    const read = (await store.readDesign(lang, made.id))!;
    expect(read).toMatchObject({ chosenPreview: 1, voiceId: "v-2", voiceDeletedAt: null, sampleModel: null, samples: [] });
  });

  it("deletes the newest version while none of its previews is saved, so the one before is current again", async () => {
    const slot = "orc-male-back";
    const kept = await design(slot);
    const bad = await design(slot);
    await store.addReview(lang, bad.id, { status: "needs-work", note: "all three wrong", bestPreview: null, clips: {}, players: [], userId: user.id });
    await store.deleteUnsavedVersion(lang, bad.id);
    expect(await store.readDesign(lang, bad.id)).toBeNull();
    expect((await store.listDesigns(lang)).filter((d) => d.slot === slot).map((d) => d.version)).toEqual([kept.version]);
    expect((await design(slot)).version).toBe(kept.version + 1);
  });

  it("refuses to delete a version with a saved voice, an older one, or a slot's only version", async () => {
    const slot = "orc-male-keep";
    const first = await design(slot);
    await expect(store.deleteUnsavedVersion(lang, first.id)).rejects.toThrow(/only version/);
    const saved = await design(slot);
    await store.saveVoice(lang, saved.id, { chosenPreview: 0, voiceId: "v-2", voiceName: "design-orc-male-keep-v2", holderId: user.id });
    await expect(store.deleteUnsavedVersion(lang, saved.id)).rejects.toThrow(/saved as a voice/);
    await design(slot);
    await expect(store.deleteUnsavedVersion(lang, first.id)).rejects.toThrow(/newest/);
  });

  it("deletes a picked version as an unsaved one, until players are shown it", async () => {
    const slot = "orc-male-picked";
    await design(slot);
    const pick = () =>
      store.createDesign({ lang, slot, prompt: "", previewText: "", previews: [], analysisId: null, analysis: { picked: true }, voice: { voiceId: "voice-7", voiceName: "Grizzled Orc" }, userId: user.id });
    await store.deleteUnsavedVersion(lang, (await pick()).id);
    const shown = await pick();
    await asSystem.query(`insert into "voice_design_showing" ("teamId", "designId", "lang", "slot") select "teamId", "id", "lang", "slot" from "voice_design" where "id" = $1`, [shown.id]);
    await expect(store.deleteUnsavedVersion(lang, shown.id)).rejects.toThrow(/players were shown/);
  });

  it("finds another version that voices with the same account voice, but not the version asked about", async () => {
    const saved = await design("orc-male-shared");
    await store.saveVoice(lang, saved.id, { chosenPreview: 0, voiceId: "v-shared", voiceName: "design-orc-male-shared-v1", holderId: user.id });
    expect(await store.voiceUsedBy(lang, "v-shared", saved.id)).toBeNull();
    const picked = await store.createDesign({ lang, slot: "orc-female-shared", prompt: "", previewText: "", previews: [], analysisId: null, analysis: { picked: true }, voice: { voiceId: "v-shared", voiceName: "x" }, userId: user.id });
    expect(await store.voiceUsedBy(lang, "v-shared", saved.id)).toEqual({ lang, slot: "orc-female-shared", version: picked.version });
    await store.markVoiceDeleted(lang, picked.id);
    expect(await store.voiceUsedBy(lang, "v-shared", saved.id)).toBeNull();
  });

  it("keeps the date each line was voiced when only one is voiced again", async () => {
    const version = await design("orc-male-one-line");
    await store.saveVoice(lang, version.id, { chosenPreview: 0, voiceId: "v-1", voiceName: "design-orc-male-one-line-v1", holderId: user.id });
    const line = (position: number, n: number) => ({ position, sha256: SHA(n), lineId: `q:${position}`, text: "t", npcName: null, characters: 1, credits: 1 });
    const made = { model: "eleven_v4", settings: {} };
    await store.replaceSamples(lang, version.id, [line(0, 10), line(1, 11)], made);
    const first = (await store.readDesign(lang, version.id))!;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await store.replaceSamples(lang, version.id, [first.samples[0], line(1, 12)], made);
    const after = (await store.readDesign(lang, version.id))!;
    expect(after.samples[0].voicedAt).toBe(first.samples[0].voicedAt);
    expect(after.samples[1].voicedAt! > first.samples[1].voicedAt!).toBe(true);
    expect(after.sampledAt).toBe(after.samples[1].voicedAt);
  });

  it("keeps one feedback summary per version, the newest replacing the last", async () => {
    const version = await design("orc-male-summary");
    expect(version.feedbackSummary).toBeNull();
    const theme = (name: string) => ({ name, summary: "s", usefulness: "high" as const, why: "w", notes: ["7|a:1"] });
    await store.saveFeedbackSummary(lang, version.id, { categories: [theme("too human")], read: { "7|a:1": "too human" }, model: "m", userId: user.id });
    await store.saveFeedbackSummary(lang, version.id, { categories: [theme("deeper")], read: { "7|a:1": "too human", "7|a:2": "deeper" }, model: "m", userId: user.id });
    const read = await store.readDesign(lang, version.id);
    expect(read?.feedbackSummary).toMatchObject({ categories: [theme("deeper")], read: { "7|a:1": "too human", "7|a:2": "deeper" } });
  });

  it("reads an id that is not a uuid as no design, not a database error", async () => {
    expect(await store.readDesign(lang, "abc")).toBeNull();
    expect(await store.isOwnAnalysis(lang, "abc")).toBe(false);
  });

  it("is the team's: another language's team sees none of them", async () => {
    expect((await store.listDesigns(lang)).length).toBeGreaterThan(0);
    expect(await store.listDesigns(other)).toEqual([]);
  });
});

describe("an analysis", () => {
  it("is read back newest first per group", async () => {
    const base = { lang, labels: { A: "orc-male-shady" }, measurements: null, model: "gemini", userId: user.id };
    await store.saveAnalysis({ ...base, group: "orc-male", result: { voices: {} } });
    const newer = await store.saveAnalysis({ ...base, group: "orc-male", result: { voices: {}, same_actor_guess: "none" } });
    const latest = await store.latestAnalyses(lang);
    expect(latest.get("orc-male")?.id).toBe(newer.id);
    expect(await store.isOwnAnalysis(lang, newer.id)).toBe(true);
    expect(await store.isOwnAnalysis(other, newer.id)).toBe(false);
  });
});
