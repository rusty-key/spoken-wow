/** The bulk run, from measuring to a decision. Needs DATABASE_URL and migrations through 0179 applied. */
import { randomBytes } from "node:crypto";

import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const id = randomBytes(6).toString("hex");
const [horde, shared] = [`quests/${id}-accept.mp3`, `gossip/${id}.mp3`];
const lineOf = (file: string, questId: number | null, originalText: string) => ({
  lineId: file.startsWith("quests") ? "q:2:accept" : `g:${id}`,
  fileName: file.split("/")[1].replace(".mp3", ""),
  questId, originalText, text: originalText, playerGender: null, generatable: true,
});
const lines = [lineOf(horde, 2, "Hail, $r."), lineOf(shared, null, "Hail, $c."), lineOf(`quests/${id}-complete.mp3`, 2, "Hail.")];
vi.mock("@/lib/quests/catalogue", async (original) => ({ ...(await original<object>()), corpus: async () => ({ lines }) }));

const { closeDb, queryIn } = await import("@/lib/db");
const { asSystem, plainTeam, testUser } = await import("@/lib/teams/testing");
const variants = await import("./variants");
const { startInfillWorker } = await import("./worker");
const { failure } = await import("@/lib/generation/errors");

type Options = NonNullable<Parameters<typeof startInfillWorker>[1]>;
const phrase = { piece: 0, start: 0, end: 2, placeholders: [0], window: { start: 0, end: 2, from: 0, to: 2 } };
const measure: Options["measure"] = async (take) => ({
  blocked: null, durationSec: 2, cuts: [], joined: [], phrases: [{ ...phrase, kinds: take.shown.includes("traveler") ? ["race"] : ["class"] }],
});
const made = { said: "Hail.", masterSha256: "m".repeat(64), lengthSec: 2, spans: [], flag: null as string | null };
const make = vi.fn<NonNullable<Options["make"]>>();
const budget = vi.fn(async () => 5);
const encode = vi.fn<NonNullable<Options["encode"]>>();

let user: Awaited<ReturnType<typeof testUser>>;
let team: string;

async function seedTake(file: string, shown: string, version = 1): Promise<void> {
  await asSystem.query(`update "take" set "isCurrent" = false where "file" = $1`, [file]);
  await asSystem.query(
    `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "sha256", "shownText", "wordTimes", "teamId")
     values ('quests', 'enUS', $1, 'q:test', $2, true, 'generated', 1, $3, $4, '{0,1}', $5)`,
    [file, version, randomBytes(32).toString("hex"), shown, team],
  );
}

/** Runs the worker until the run is in `state`. */
async function until(state: string): Promise<void> {
  const worker = startInfillWorker(() => true, { measure, make, budget, encode, apiKeyFor: async () => "key", idleMs: 20 });
  try {
    await vi.waitFor(async () => expect((await variants.runStatus())?.state).toBe(state), { timeout: 8000, interval: 50 });
  } finally {
    await worker.stop();
  }
}

beforeEach(async () => {
  user = await testUser();
  team = await plainTeam("enUS");
  await seedTake(horde, "Hail, traveler.");
  await seedTake(shared, "Hail, adventurer.");
  make.mockReset().mockResolvedValue({ ok: true, made });
  budget.mockClear();
  encode.mockReset().mockImplementation(async (plan) => {
    if (plan.uncut) await variants.savePieces(plan, []);
    for (const each of plan.variants) await variants.saveEncoding(plan, each.id, { encodedSha256: `ogg-${each.id}`, bytes: 1, lengthSec: 2 });
  });
});
afterEach(async () => {
  for (const table of ["infill_variant", "infill_plan", "infill_run"]) await asSystem.query(`delete from "${table}"`);
  await asSystem.query(`delete from "take" where "file" = any($1)`, [[horde, shared]]);
  await user.cleanup();
});
afterAll(closeDb);

async function measured() {
  expect(await variants.prepareRun(user.id)).toBe(true);
  await until("ready");
}

it("measures every line, then makes each variant once and no more", async () => {
  await measured();
  // Five races of the Horde's, and all nine classes for a line both sides hear.
  expect(await variants.runStatus()).toMatchObject({ lines: 2, measured: 2, blocked: [], total: 14, missing: 14, counts: { waiting: 0 } });
  expect((await variants.runStatus())!.costUsd).toBeGreaterThan(0);

  expect(await variants.startRun(user.id, false, 12.5)).toBe(14);
  expect(await variants.startRun(user.id, false, 12.5)).toBe(0);
  await until("ready");
  expect(make).toHaveBeenCalledTimes(14);
  const races = make.mock.calls.map(([, , reader]) => reader.race).filter(Boolean);
  expect(races.sort()).toEqual(["orc", "tauren", "troll", "undead", "windshaper skyborne"]);
  expect(await variants.runStatus()).toMatchObject({ missing: 0, creditAtStart: 12.5, counts: { made: 14 } });
  expect(await variants.startRun(user.id, false, null)).toBe(0);
  expect((await variants.runStatus())?.state).toBe("ready");
}, 20_000);

it("approves all but the flagged, and lets the newest decision stand", async () => {
  await measured();
  make.mockImplementation(async (_take, _phrase, reader) => ({ ok: true, made: { ...made, flag: reader.class === "mage" ? "odd" : null } }));
  await variants.startRun(user.id, false, null);
  await until("ready");
  expect(await variants.approveAll(user.id)).toBe(13);
  expect((await variants.runStatus())?.counts).toMatchObject({ approved: 13, flagged: 1, made: 0 });
  expect([...(await variants.filesWith("flagged"))]).toEqual([shared]);
  expect([...(await variants.filesWith("made"))]).toEqual([]);

  const druid = (await variants.variantsOf([shared])).get(shared)!.find((each) => each.class === "druid")!;
  expect(await variants.decideVariant(druid.id, false, user.id)).toMatchObject({ state: "rejected" });
  // Rejected means the take plays as it is: generating all again does not buy it back.
  expect(await variants.runStatus()).toMatchObject({ missing: 0, counts: { approved: 12, rejected: 1 } });
  expect(await variants.remakeVariant(druid.id, user.id, null)).toMatchObject({ state: "waiting", class: "druid" });
  expect(await variants.remakeVariant(druid.id, user.id, null)).toBe("busy");
  await until("ready");
  expect((await variants.runStatus())?.counts).toMatchObject({ approved: 12, made: 1, rejected: 0 });
}, 20_000);

it("prepares each approved variant for the packs once, and passes over a take that fails", async () => {
  await measured();
  await variants.startRun(user.id, false, null);
  await until("ready");
  expect(encode).not.toHaveBeenCalled();
  await variants.approveAll(user.id);
  expect((await variants.runStatus())?.encoding).toBe(14);

  const works = encode.getMockImplementation()!;
  encode.mockImplementation(async (plan, going) => {
    if (plan.file === horde) throw new Error("no audio");
    return works(plan, going);
  });
  const worker = startInfillWorker(() => true, { measure, make, budget, encode, apiKeyFor: async () => "key", idleMs: 20 });
  await vi.waitFor(async () => expect((await variants.runStatus())?.encoding).toBe(5));
  await worker.stop();
  expect(encode).toHaveBeenCalledTimes(2);
  expect((await variants.runStatus())?.stuck).toEqual([{ file: horde, reason: "no audio" }]);
  expect(encode.mock.calls.map(([plan]) => [plan.file, plan.uncut, plan.variants.length]).sort()).toEqual([[shared, true, 9], [horde, true, 5]]);

  // A new attempt changes nothing until someone decides on it.
  encode.mockClear();
  const [mage] = (await variants.variantsOf([shared])).get(shared)!.filter((each) => each.class === "mage");
  await variants.remakeVariant(mage.id, user.id, null);
  await until("ready");
  expect((await variants.runStatus())?.encoding).toBe(5);
  const [again] = (await variants.variantsOf([shared])).get(shared)!.filter((each) => each.class === "mage");
  await variants.decideVariant(again.id, true, user.id);
  expect((await variants.runStatus())?.encoding).toBe(6);
}, 20_000);

it("tries a take that could not be prepared again, without a restart", async () => {
  await measured();
  await variants.startRun(user.id, false, null);
  await until("ready");
  await variants.approveAll(user.id);
  encode.mockRejectedValueOnce(new Error("The bucket is down."));
  const worker = startInfillWorker(() => true, { measure, make, budget, encode, apiKeyFor: async () => "key", idleMs: 20, retryMs: 50, restMs: 0 });
  try {
    await vi.waitFor(async () => expect(await variants.runStatus()).toMatchObject({ encoding: 0, stuck: [] }), { timeout: 5000 });
  } finally {
    await worker.stop();
  }
  expect(encode).toHaveBeenCalledTimes(3);
}, 20_000);

it("never buys a variant of a take that was replaced", async () => {
  await measured();
  await variants.startRun(user.id, false, null);
  await seedTake(shared, "Hail, adventurer.", 2);
  await until("ready");
  expect(make).toHaveBeenCalledTimes(5);
  expect(await variants.runStatus()).toMatchObject({ measured: 1, total: 5 });
  await measured();
  expect(await variants.runStatus()).toMatchObject({ measured: 2, missing: 9 });
}, 20_000);

it("pauses with the reason when credit runs out, and goes on from there", async () => {
  await measured();
  budget.mockResolvedValue(1);
  make.mockResolvedValueOnce({ ok: true, made }).mockResolvedValueOnce({ ok: false, failure: failure("quota", "No credit left.") });
  await variants.startRun(user.id, false, null);
  await until("paused");
  expect(await variants.runStatus()).toMatchObject({ problem: "No credit left.", counts: { made: 1, waiting: 13, making: 0, failed: 0 } });
  await variants.resumeRun(user.id);
  await until("ready");
  expect(await variants.runStatus()).toMatchObject({ problem: null, counts: { made: 14 } });
  budget.mockResolvedValue(5);
}, 20_000);

it("lists what failed as missing, and drops what waits when cancelled", async () => {
  await measured();
  make.mockResolvedValueOnce({ ok: false, failure: failure("upstream", "Bad audio.") });
  await variants.startRun(user.id, false, null);
  await until("ready");
  expect(await variants.runStatus()).toMatchObject({ missing: 1, counts: { failed: 1, made: 13 } });
  expect(await variants.startRun(user.id, false, null)).toBe(1);
  await variants.cancelRun();
  expect(await variants.runStatus()).toMatchObject({ state: "ready", counts: { waiting: 0 } });
}, 20_000);

it("lets the owner's own fish.audio lines go first", async () => {
  await measured();
  const batch = await asSystem.query<{ id: string }>(
    `insert into "regeneration_batch" ("label", "source", "lang", "createdBy", "teamId") values ('t', 'quests', 'enUS', $1, $2) returning "id"`,
    [user.id, team],
  );
  await asSystem.query(
    `insert into "regeneration_job" ("batchId", "source", "lang", "lineId", "file", "npcName", "preview", "characters", "provider", "owner", "state", "teamId")
     select $1, 'quests', 'enUS', 'q:1', $2 || n, 'n', 'p', 1, 'fish', $3, 'pending', $4 from generate_series(1, 5) n`,
    [batch.rows[0].id, `quests/${id}-ahead-`, user.id, team],
  );
  try {
    await variants.startRun(user.id, true, null);
    const worker = startInfillWorker(() => true, { measure, make, budget, encode, apiKeyFor: async () => "key", idleMs: 20 });
    await vi.waitFor(() => expect(budget.mock.calls.length).toBeGreaterThan(3));
    await worker.stop();
    expect(make).not.toHaveBeenCalled();
  } finally {
    await asSystem.query(`delete from "regeneration_batch" where "id" = $1`, [batch.rows[0].id]);
  }
  await until("ready");
  expect(make).toHaveBeenCalledTimes(14);
}, 20_000);

it("measures again what was blocked, and keeps the plans of variants already made", async () => {
  expect(await variants.prepareRun(user.id)).toBe(true);
  const fails: Options["measure"] = async (take, sentences) => {
    if (take.shown.includes("adventurer")) throw new Error("The bucket is down.");
    return measure(take, sentences);
  };
  const worker = startInfillWorker(() => true, { measure: fails, make, budget, apiKeyFor: async () => "key", idleMs: 20 });
  await vi.waitFor(async () => expect((await variants.runStatus())?.state).toBe("ready"), { timeout: 8000, interval: 50 });
  await worker.stop();
  expect((await variants.runStatus())!.blocked).toHaveLength(1);
  await variants.startRun(user.id, false, null);
  await until("ready");

  await measured();
  expect(await variants.runStatus()).toMatchObject({ measured: 2, blocked: [], total: 14, missing: 9, counts: { made: 5 } });
}, 20_000);

it("gives up on a variant whose line no longer names a class", async () => {
  await measured();
  const line = lines[1];
  const before = line.originalText;
  line.originalText = "Hail.";
  try {
    await variants.startRun(user.id, false, null);
    await until("ready");
  } finally {
    line.originalText = before;
  }
  expect(await variants.runStatus()).toMatchObject({ counts: { made: 5, failed: 9 } });
  expect(make).toHaveBeenCalledTimes(5);
}, 20_000);

it("drops a variant refused after its run was cancelled", async () => {
  await measured();
  make.mockImplementation(async () => {
    await variants.cancelRun();
    return { ok: false, failure: failure("rate-limit", "Slow down.") };
  });
  await variants.startRun(user.id, false, null);
  await until("ready");
  await vi.waitFor(async () => expect((await variants.runStatus())?.counts).toMatchObject({ waiting: 0, making: 0 }));
}, 20_000);

it("keeps a team's run to itself", async () => {
  await measured();
  const other = await asSystem.query<{ id: string }>(`insert into "team" ("slug", "name") values ($1, $1) returning "id"`, [`t-${id}`]);
  try {
    for (const table of ["infill_run", "infill_plan"]) {
      expect(await queryIn(other.rows[0].id, `select 1 from "${table}"`)).toEqual([]);
    }
  } finally {
    await asSystem.query(`delete from "team" where "id" = $1`, [other.rows[0].id]);
  }
});
