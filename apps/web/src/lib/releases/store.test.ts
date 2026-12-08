import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { ALL_TEAMS, closeDb, db, withTeam } from "@/lib/db";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, ownTeam, unowned, systemRows, testUser } from "@/lib/teams/testing";

import {
  ReleaseBusyError,
  activeRun,
  cancelQueued,
  claimNext,
  lastDoneRuns,
  iconChangedSections,
  lastReleasedAt,
  recordIcon,
  latestPackVersions,
  packReleases,
  recentRuns,
  runById,
  startRun,
  updateRun,
} from "./store";

// Only this file touches release_run, and vitest.config runs files one at a time, so the
// one-active index cannot be tripped by another suite.
describe("release runs", () => {
  let user: Awaited<ReturnType<typeof testUser>>;
  let fr: Awaited<ReturnType<typeof ownTeam>>;
  let de: Awaited<ReturnType<typeof ownTeam>>;

  beforeAll(async () => {
    user = await testUser("release-user");
    fr = await ownTeam("frFR");
    de = await ownTeam("deDE");
  });

  afterEach(async () => {
    await asSystem.query(`delete from "release_run"`);
    await asSystem.query(`delete from "activity" where "kind" like 'release.%'`);
  });

  afterAll(async () => {
    await de.restore();
    await fr.restore();
    await user.cleanup();
    await closeDb();
  });

  it("queues a second press while one is active, even another team's, and keeps its bump", async () => {
    const first = await startRun("quests", "frFR", user.id);
    expect(first.state).toBe("dispatching");
    const second = await startRun("places", "deDE", user.id, { bump: "minor" });
    expect(second).toMatchObject({ state: "queued", bump: "minor", kind: "release", stage: false, teamId: de.team });
    expect((await activeRun())?.id).toBe(first.id);
  });

  it("keeps a press's notes for the job, and none when it wrote none", async () => {
    const noted = await startRun("quests", "frFR", user.id, { notes: "**Nouveau :** la Marche de l'Ouest" });
    expect((await runById(noted.id))?.notes).toBe("**Nouveau :** la Marche de l'Ouest");
    const plain = await startRun("places", "deDE", user.id);
    expect(plain.notes).toBeNull();
  });

  it("refuses a second press that may not queue, naming the first even when it is another team's", async () => {
    await startRun("quests", "frFR", user.id);
    const error = await startRun("places", "deDE", user.id, { queue: false }).catch((e) => e);
    expect(error).toBeInstanceOf(ReleaseBusyError);
    expect((error as ReleaseBusyError).active).toEqual({ section: "quests", lang: "frFR" });
  });

  it("queues a press behind one already waiting, though nothing is active", async () => {
    const first = await startRun("quests", "frFR", user.id);
    await startRun("places", "deDE", user.id);
    await updateRun(first.id, { state: "done" });
    expect((await startRun("bosses", "frFR", user.id)).state).toBe("queued");
  });

  it("starts the oldest queued run once nothing is active, and only one", async () => {
    const first = await startRun("quests", "frFR", user.id);
    const second = await startRun("places", "deDE", user.id, { bump: "major" });
    await startRun("bosses", "frFR", user.id);
    expect(first.startedAt).toEqual(first.createdAt);
    expect(second.startedAt).toBeNull();
    expect(await claimNext()).toBeNull();
    await updateRun(first.id, { state: "done" });
    const claimed = await claimNext();
    expect(claimed).toMatchObject({ id: second.id, state: "dispatching", bump: "major" });
    // A queued run builds from when it leaves the queue, not from its press.
    expect(claimed!.startedAt!.getTime()).toBeGreaterThan(second.createdAt.getTime());
    expect(await claimNext()).toBeNull();
    expect((await activeRun())?.id).toBe(second.id);
  });

  it("starts the oldest queued run though another claimer holds it, waiting rather than passing over it, and only once", async () => {
    const first = await startRun("quests", "frFR", user.id);
    const second = await startRun("places", "deDE", user.id);
    await startRun("bosses", "frFR", user.id);
    await updateRun(first.id, { state: "done" });
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const holding = new Promise<void>((resolve) => (locked = resolve));
    // Another claimer that has the oldest row locked and settles without starting it.
    const holder = withTeam(ALL_TEAMS, async (client) => {
      await client.query(`select 1 from "release_run" where "id" = $1 for update`, [second.id]);
      locked();
      await released;
    });
    await holding;
    // Two workers asking at once: one starts it, and the other, having waited, starts nothing.
    const claims = Promise.all([claimNext(), claimNext()]);
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();
    await holder;
    const [a, b] = await claims;
    expect([a, b].filter((run) => run !== null)).toEqual([expect.objectContaining({ id: second.id, state: "dispatching" })]);
    expect((await activeRun())?.id).toBe(second.id);
  });

  it("cancels a queued run, and only a queued one", async () => {
    const first = await startRun("quests", "frFR", user.id);
    const second = await startRun("places", "frFR", user.id);
    expect(await cancelQueued(first.id)).toBeNull();
    expect(await cancelQueued(second.id)).toMatchObject({ state: "failed", error: "Cancelled" });
    expect(await cancelQueued(second.id)).toBeNull();
    await updateRun(first.id, { state: "done" });
    expect(await claimNext()).toBeNull();
  });

  it("finds a run by its id, and nothing for an id that is not a uuid, rather than failing the query", async () => {
    const run = await startRun("quests", "frFR", user.id);
    expect((await runById(run.id))?.id).toBe(run.id);
    expect(await runById("-".repeat(36))).toBeNull();
    expect(await runById("not-a-run")).toBeNull();
  });

  it("reads a run from before kinds as a release", async () => {
    const run = await startRun("quests", "frFR", user.id);
    expect(run).toMatchObject({ kind: "release", stage: false, staged: null, promotes: null });
  });

  it("starts again once the active run is done", async () => {
    const first = await startRun("quests", "frFR", user.id);
    await updateRun(first.id, { state: "done" });
    expect(await activeRun()).toBeNull();
    const second = await startRun("places", "deDE", user.id);
    expect(second.id).not.toBe(first.id);
  });

  it("finds a section's last release however many runs came after it", async () => {
    const done = await startRun("bosses", "deDE", user.id);
    await updateRun(done.id, { state: "done", version: "1.0.0" });
    for (let i = 0; i < 3; i++) {
      const later = await startRun("bosses", "deDE", user.id);
      await updateRun(later.id, { state: "failed", error: "no" });
    }
    const runs = await lastDoneRuns("deDE");
    expect(runs.map((run) => [run.section, run.version])).toEqual([["bosses", "1.0.0"]]);
  });

  it("lists a language's released pack versions newest first, and each language's newest, across teams", async () => {
    const run = async (section: string, lang: "frFR" | "deDE", patch: Parameters<typeof updateRun>[1]) =>
      updateRun((await startRun(section, lang, user.id)).id, patch);
    await run("quests", "frFR", { state: "done", version: "1.2.0" });
    await run("quests", "frFR", { state: "done", version: "1.3.0" });
    await run("quests", "frFR", { state: "unchanged" });
    await run("quests", "frFR", { state: "failed", error: "no" });
    await run("quests", "deDE", { state: "done", version: "2.0.1" });
    await run("places", "deDE", { state: "done", version: "9.0.0" });
    const releases = await packReleases("quests", "frFR");
    expect(releases.map((r) => r.version)).toEqual(["1.3.0", "1.2.0"]);
    expect(Date.parse(releases[0].at)).toBeGreaterThan(Date.parse(releases[1].at));
    expect(await packReleases("quests", "deDE")).toMatchObject([{ version: "2.0.1" }]);
    expect(await packReleases("readables", "frFR")).toEqual([]);
    expect(await latestPackVersions("quests")).toEqual({ frFR: "1.3.0", deDE: "2.0.1" });
  });

  it("counts a section as released from a run that released or found nothing, not one that failed", async () => {
    const done = await startRun("quests", "deDE", user.id);
    await updateRun(done.id, { state: "done", version: "1.0.0" });
    const unchanged = await startRun("places", "deDE", user.id);
    await updateRun(unchanged.id, { state: "unchanged" });
    const failed = await startRun("bosses", "deDE", user.id);
    await updateRun(failed.id, { state: "failed", error: "no" });
    const released = await lastReleasedAt("deDE");
    expect([...released.keys()].sort()).toEqual(["places", "quests"]);
    expect(released.get("quests")?.getTime()).toBe(done.createdAt.getTime());
  });

  it("records the icon a run builds with, and counts a section whose icon players lack", async () => {
    const icon = (fill: number) => Buffer.alloc(18 + 64 * 64 * 4, fill);
    const setIcon = (section: string, tga: Buffer) =>
      asSystem.query(
        `insert into "pack_icon" ("teamId", "lang", "section", "tga") values ($1, 'deDE', $2, $3)
         on conflict ("teamId", "lang", "section") do update set "tga" = excluded."tga"`,
        [de.team, section, tga],
      );
    try {
      expect(await iconChangedSections("deDE")).toEqual([]);
      await setIcon("places", icon(1));
      expect(await iconChangedSections("deDE")).toEqual(["places"]);

      const run = await startRun("places", "deDE", user.id);
      expect(await recordIcon(run)).toEqual(icon(1));
      // Set while the run builds: the run still ships the one it recorded.
      await setIcon("places", icon(2));
      await updateRun(run.id, { state: "done", version: "1.0.1" });
      expect(await iconChangedSections("deDE")).toEqual(["places"]);

      await setIcon("places", icon(1));
      expect(await iconChangedSections("deDE")).toEqual([]);
      await asSystem.query(`delete from "pack_icon" where "teamId" = $1`, [de.team]);
      expect(await iconChangedSections("deDE")).toEqual(["places"]);
    } finally {
      await asSystem.query(`delete from "pack_icon" where "teamId" = $1`, [de.team]);
    }
  });

  it("keeps a run to its own language's team, and names it by slug for the job", async () => {
    const run = await startRun("quests", "frFR", user.id);
    const [{ slug }] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [fr.team]);
    expect(run.teamSlug).toBe(slug);
    expect((await updateRun(run.id, { step: "lookup" })).teamSlug).toBe(slug);
    expect(await recentRuns("deDE", 10)).toEqual([]);
    expect(await recentRuns("frFR", 10)).toHaveLength(1);
  });

  it("lists only the asked language's runs when a team holds several", async () => {
    const moved = await unowned("esES");
    await db().query(`insert into "team_language" ("teamId", "lang", "packName") values ($1, 'esES', 'plain')`, [fr.team]);
    forgetTeams();
    try {
      await updateRun((await startRun("quests", "frFR", user.id)).id, { state: "done" });
      await startRun("places", "esES", user.id);
      expect((await recentRuns("frFR", 10)).map((r) => r.lang)).toEqual(["frFR"]);
      expect((await recentRuns("esES", 10)).map((r) => r.lang)).toEqual(["esES"]);
    } finally {
      await db().query(`delete from "team_language" where "teamId" = $1 and "lang" = 'esES'`, [fr.team]);
      await moved.restore();
    }
  });

  it("lists nothing for a language no team owns", async () => {
    const gone = await unowned("itIT");
    try {
      expect(await recentRuns("itIT", 10)).toEqual([]);
    } finally {
      await gone.restore();
    }
  });

  it("never reopens a settled run, however late the write", async () => {
    const run = await startRun("quests", "frFR", user.id);
    await updateRun(run.id, { state: "done" });
    const late = await updateRun(run.id, { state: "running", step: "Build, step 2 of 2" });
    expect(late).toMatchObject({ state: "done", step: null });
    expect(await activeRun()).toBeNull();
  });

  it("records activity for the start and, once, for the finish", async () => {
    const run = await startRun("readables", "frFR", user.id);
    await updateRun(run.id, { state: "running", step: "build" });
    await updateRun(run.id, { state: "failed", error: "boom" });
    const settled = await updateRun(run.id, { state: "failed" });
    expect(settled.finishedAt).not.toBeNull();
    const rows = await systemRows<{ kind: string; teamId: string; detail: unknown }>(
      `select "kind", "teamId", "detail" from "activity" where "kind" like 'release.%' order by "id"`,
    );
    expect(rows.map((r) => r.kind)).toEqual(["release.started", "release.finished"]);
    expect(rows[0].detail).toEqual({ section: "readables" });
    expect(rows[1].detail).toEqual({ section: "readables", state: "failed" });
    expect(rows.every((r) => r.teamId === fr.team)).toBe(true);
  });
});
