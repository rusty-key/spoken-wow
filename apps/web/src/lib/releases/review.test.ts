/** Needs DATABASE_URL and migrations through 0193. The job is never spawned, and no email is sent. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closeDb } from "@/lib/db";
import { asTeam } from "@/lib/teams/acting";
import { forgetTeams } from "@/lib/teams/store";
import { asSystem, dropTeam, newTeamIn, ownTeam, systemRows, testUser } from "@/lib/teams/testing";

const droplet = vi.hoisted(() => ({ startDropletRun: vi.fn() }));
vi.mock("./droplet", async (original) => ({ ...(await original<typeof import("./droplet")>()), ...droplet }));

const encode = vi.hoisted(() => ({ encodeMissingForPack: vi.fn() }));
vi.mock("@/lib/takes/encode", () => encode);

const mail = vi.hoisted(() => ({ sent: [] as { to: string; subject: string; text: string }[] }));
vi.mock("@/lib/email", () => ({
  sendEmail: async (to: string, subject: string, text: string) => {
    mail.sent.push({ to, subject, text });
    return true;
  },
}));

import { releaseQueue } from "./queue";
import { approve, delistPack, liveTeamPacks, reject, ReviewError, waitingCount, waitingLines, waitingReviews } from "./review";
import { cancelQueued, lastReleasedAt, startRun, updateRun } from "./store";
import { forgetReleaseCheck, syncActive } from "./sync";

const STAGED = {
  version: "1.0.0",
  packs: { SpokenPlacesAudio_frFR_second: { rev: "20261118T000000Z", baseRev: null, manifestSha256: "m", lang: "frFR" } },
  languages: {},
};

let presser: Awaited<ReturnType<typeof testUser>>;
let owner: Awaited<ReturnType<typeof testUser>>;
let fr: Awaited<ReturnType<typeof ownTeam>>;
let second = "";
let slug = "";
let shared = "";

beforeAll(async () => {
  presser = await testUser("release-review-presser");
  owner = await testUser("release-review-owner");
  await asSystem.query(`update "user" set "role" = 'admin' where "id" = $1`, [owner.id]);
  fr = await ownTeam("frFR");
  second = await newTeamIn("frFR", false, "second");
  [{ slug }] = await systemRows<{ slug: string }>(`select "slug" from "team" where "id" = $1`, [second]);
});

beforeEach(() => {
  shared = mkdtempSync(join(tmpdir(), "release-review-"));
  vi.stubEnv("SPOKEN_RELEASE_ENV", join(shared, "release.env"));
  forgetReleaseCheck();
  mail.sent.length = 0;
  droplet.startDropletRun.mockReset().mockResolvedValue(undefined);
  encode.encodeMissingForPack.mockReset().mockResolvedValue(undefined);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await asSystem.query(`delete from "release_run" where "promotes" is not null`);
  await asSystem.query(`delete from "release_run"`);
  await asSystem.query(`delete from "activity" where "kind" like 'release.%'`);
});

afterAll(async () => {
  await asSystem.query(`delete from "activity" where "teamId" = $1`, [second]);
  await dropTeam(second);
  await fr.restore();
  await presser.cleanup();
  await owner.cleanup();
  forgetTeams();
  await closeDb();
});

/** A version of the second team's places, staged and waiting; pressed an hour ago, and started then unless `startedAgo`. */
async function waiting(section = "places", startedAgo: string | null = null): Promise<string> {
  const [{ id }] = await systemRows<{ id: string }>(
    `insert into "release_run" ("teamId", "section", "lang", "state", "requestedBy", "stage", "staged", "version", "createdAt", "startedAt", "finishedAt")
     values ($1, $2, 'frFR', 'awaiting_review', $3, true, $4, '1.0.0', now() - interval '1 hour', now() - $5::interval, now()) returning "id"`,
    [second, section, presser.id, JSON.stringify(STAGED), startedAgo ?? "1 hour"],
  );
  return id;
}

function exits(id: string, code: number, log: string) {
  const dir = join(shared, "release-runs", id);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries({ log, heartbeat: "", exit: String(code) })) writeFileSync(join(dir, name), text);
}

const row = async (id: string) =>
  (await systemRows<{ state: string; version: string | null; error: string | null; reviewedBy: string | null; reviewNote: string | null }>(
    `select "state", "version", "error", "reviewedBy", "reviewNote" from "release_run" where "id" = $1`, [id],
  ))[0];

const presserMail = () => mail.sent.filter((m) => m.to === `${presser.id}@example.invalid`);

describe("approve", () => {
  it("queues a promotion of what was staged, whose success makes the version done for the team", async () => {
    const id = await waiting();
    const promote = await approve(id, owner.id);
    expect(promote).toMatchObject({ kind: "promote", promotes: id, staged: STAGED, teamId: second, section: "places", lang: "frFR" });
    expect(await row(id)).toMatchObject({ state: "approved", reviewedBy: owner.id });
    expect(droplet.startDropletRun).toHaveBeenCalledTimes(1);
    expect(droplet.startDropletRun.mock.calls[0][0]).toMatchObject({ id: promote.id, kind: "promote", teamSlug: slug });
    expect(encode.encodeMissingForPack).not.toHaveBeenCalled();
    const before = await asTeam("frFR", second, () => lastReleasedAt("frFR"));
    expect(before.has("places")).toBe(false);

    exits(promote.id, 0, "==> promoted 1.0.0: SpokenPlacesAudio_frFR_second\n");
    await syncActive();
    expect(await row(id)).toMatchObject({ state: "done", version: "1.0.0" });
    expect((await row(promote.id)).state).toBe("done");
    // Counted from the staged run's start, which is when its build read the takes.
    const after = await asTeam("frFR", second, () => lastReleasedAt("frFR"));
    expect(after.has("places")).toBe(true);
    expect(presserMail().map((m) => m.subject)).toEqual([expect.stringContaining("Approved")]);
  });

  it("waits its turn behind a running release", async () => {
    await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    const promote = await approve(await waiting(), owner.id);
    expect(promote.state).toBe("queued");
  });

  it("settles a release whose job finished before queueing the promotion, so it starts at once", async () => {
    const running = await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    exits(running.id, 0, "==> released 1.0.1: SpokenBossesAudio_frFR\n");
    const promote = await approve(await waiting(), owner.id);
    expect((await row(running.id)).state).toBe("done");
    expect(promote.state).toBe("dispatching");
  });

  it("puts the version back to wait when its queued promotion is cancelled", async () => {
    await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    const id = await waiting();
    const promote = await approve(id, owner.id);
    await cancelQueued(promote.id);
    expect(await row(id)).toMatchObject({ state: "awaiting_review", error: "Approving failed: Cancelled" });
    await approve(id, owner.id);
    expect((await row(id)).state).toBe("approved");
  });

  it("is not replaced by a newer version while it is being listed, and gives way to it if listing fails", async () => {
    await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    const id = await waiting();
    const promote = await approve(id, owner.id);
    const [{ id: newer }] = await systemRows<{ id: string }>(
      `insert into "release_run" ("teamId", "section", "lang", "state", "requestedBy", "stage")
       values ($1, 'places', 'frFR', 'queued', $2, true) returning "id"`,
      [second, presser.id],
    );
    await updateRun(newer, { state: "awaiting_review", version: "1.0.1", staged: STAGED });
    expect((await row(id)).state).toBe("approved");
    await cancelQueued(promote.id);
    expect((await row(id)).state).toBe("superseded");
    expect((await row(newer)).state).toBe("awaiting_review");
  });

  it("leaves the version waiting, with the reason, when the promotion fails", async () => {
    const id = await waiting();
    const promote = await approve(id, owner.id);
    exits(promote.id, 1, "error: SpokenPlacesAudio_frFR_second changed on the channel since it was staged: ask Second to release again\n");
    await syncActive();
    expect(await row(id)).toMatchObject({
      state: "awaiting_review",
      error: "Approving failed: SpokenPlacesAudio_frFR_second changed on the channel since it was staged: ask Second to release again",
    });
    expect(presserMail()).toEqual([]);
  });

  it("refuses a version that is not waiting, and one already approved", async () => {
    const id = await waiting();
    await asSystem.query(`update "release_run" set "state" = 'superseded' where "id" = $1`, [id]);
    await expect(approve(id, owner.id)).rejects.toMatchObject({ status: 409 });
    const again = await waiting("bosses");
    await approve(again, owner.id);
    await expect(approve(again, owner.id)).rejects.toMatchObject({ status: 409 });
    await expect(approve("00000000-0000-0000-0000-000000000000", owner.id)).rejects.toBeInstanceOf(ReviewError);
  });
});

describe("reject", () => {
  it("refuses a version already approved, which is being listed", async () => {
    await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    const id = await waiting();
    await approve(id, owner.id);
    await expect(reject(id, owner.id, "Too late")).rejects.toMatchObject({ status: 409 });
    expect((await row(id)).state).toBe("approved");
  });

  it("needs a reason", async () => {
    const id = await waiting();
    await expect(reject(id, owner.id, "  ")).rejects.toMatchObject({ status: 400 });
    expect((await row(id)).state).toBe("awaiting_review");
  });

  it("settles the version rejected with the reason, and tells whoever pressed it", async () => {
    const id = await waiting();
    await reject(id, owner.id, "Half the takes clip at the end.");
    expect(await row(id)).toMatchObject({ state: "rejected", reviewedBy: owner.id, reviewNote: "Half the takes clip at the end." });
    expect(presserMail()).toEqual([expect.objectContaining({ text: expect.stringContaining("Half the takes clip at the end.") })]);
    const activity = await systemRows<{ kind: string; teamId: string }>(`select "kind", "teamId" from "activity" where "kind" = 'release.rejected'`);
    expect(activity).toEqual([{ kind: "release.rejected", teamId: second }]);
  });
});

describe("rejecting a version on the Preview channel", () => {
  const previewed = async () => {
    const id = await waiting();
    await asSystem.query(`update "release_run" set "preview" = true where "id" = $1`, [id]);
    return id;
  };
  const withdrawal = async () => (await systemRows<{ id: string; promotes: string }>(`select "id", "promotes" from "release_run" where "kind" = 'withdraw'`))[0];

  it("queues its withdrawal, and stays rejected once that is done", async () => {
    const id = await previewed();
    await reject(id, owner.id, "Broken");
    const run = await withdrawal();
    expect(run.promotes).toBe(id);
    expect(droplet.startDropletRun.mock.calls[0][0]).toMatchObject({ id: run.id, kind: "withdraw", staged: STAGED });
    exits(run.id, 0, "==> withdrew SpokenPlacesAudio_frFR_second\n");
    await syncActive();
    expect((await row(id)).state).toBe("rejected");
  });

  it("waits again with the reason when the withdrawal fails, since testers still have it", async () => {
    const id = await previewed();
    await reject(id, owner.id, "Broken");
    exits((await withdrawal()).id, 1, "error: network down\n");
    await syncActive();
    expect(await row(id)).toMatchObject({ state: "awaiting_review", error: "Taking it off the Preview channel failed: network down" });
  });

  it("queues none for a version only staged", async () => {
    await reject(await waiting(), owner.id, "Broken");
    expect(await withdrawal()).toBeUndefined();
  });
});

describe("a later release of a pack with a version waiting", () => {
  const settle = async (state: "done" | "unchanged", { stage = false, preview = false, waitingPreview = true } = {}) => {
    const id = await waiting();
    await asSystem.query(`update "release_run" set "preview" = $2 where "id" = $1`, [id, waitingPreview]);
    const [{ id: later }] = await systemRows<{ id: string }>(
      `insert into "release_run" ("kind", "teamId", "section", "lang", "state", "stage", "preview")
       select 'release', "teamId", "section", "lang", 'running', $2, $3 from "release_run" where "id" = $1 returning "id"`,
      [id, stage, preview],
    );
    await updateRun(later, { state });
    return (await row(id)).state;
  };

  it("replaces the waiting version once released, since approving it would undo the release", async () => {
    expect(await settle("done")).toBe("superseded");
    expect(await settle("done", { waitingPreview: false })).toBe("superseded");
  });

  it("replaces a waiting preview when nothing changed, since the publish took it off the Preview channel", async () => {
    expect(await settle("unchanged")).toBe("superseded");
    expect(await settle("unchanged", { stage: true, preview: true })).toBe("superseded");
  });

  it("leaves what it did not touch: a version only staged, and a preview when a plain staging changes nothing", async () => {
    expect(await settle("unchanged", { waitingPreview: false })).toBe("awaiting_review");
    await asSystem.query(`update "release_run" set "state" = 'superseded' where "state" = 'awaiting_review' and "teamId" = $1`, [second]);
    expect(await settle("unchanged", { stage: true })).toBe("awaiting_review");
  });
});

describe("the review page's lists", () => {
  /** A take cut `ago` before now: before the waiting version was pressed, by default. */
  const take = (team: string, file: string, { version = 1, current = true, ago = "2 hours" } = {}) =>
    asSystem.query(
      `insert into "take" ("source", "lang", "file", "lineId", "version", "isCurrent", "origin", "bytes", "teamId", "createdAt")
       values ('places', 'frFR', $1, $2, $3, $4, 'generated', 1, $5, now() - $6::interval)`,
      [file, `z:${file}`, version, current, team, ago],
    );

  afterEach(async () => {
    await asSystem.query(`delete from "take" where "file" like 'review-test-%'`);
  });

  it("lists a waiting version with what it changes as its team counts it, not as the plain team", async () => {
    await take(second, "review-test-ours-1");
    await take(second, "review-test-ours-2");
    await take(fr.team, "review-test-theirs");
    const id = await waiting();
    const waits = await waitingReviews();
    expect(waits).toHaveLength(1);
    expect(await waitingCount()).toBe(1);
    expect(waits[0]).toMatchObject({ id, team: { id: second, slug }, lang: "frFR", section: "places", version: "1.0.0", approving: false });
    expect(waits[0].pending).toMatchObject({ count: 2, changes: [], people: [{ id: null, count: 2 }] });
    expect(waits[0].notes).toBeNull();
    // The lines come when the dialog opens.
    expect((await waitingLines(id))?.changes.map((c) => c.file).sort()).toEqual(["review-test-ours-1", "review-test-ours-2"]);
  });

  it("shows a waiting version's notes, which go live with it", async () => {
    const id = await waiting();
    await asSystem.query(`update "release_run" set "notes" = 'Nouvelles voix à Elwynn' where "id" = $1`, [id]);
    expect((await waitingReviews())[0].notes).toBe("Nouvelles voix à Elwynn");
  });

  it("shows the generated notes of a release staged without any", async () => {
    const id = await waiting();
    await asSystem.query(`update "release_run" set "staged" = $2 where "id" = $1`, [id, { ...STAGED, notes: "New Elwynn voices" }]);
    expect((await waitingReviews())[0].notes).toBe("New Elwynn voices");
  });

  it("shows the icon a waiting version was built with, whatever the team has set since", async () => {
    const id = await waiting();
    expect((await waitingReviews())[0].icon).toBeNull();
    const tga = Buffer.alloc(18 + 64 * 64 * 4, 7);
    await asSystem.query(`update "release_run" set "icon" = $2 where "id" = $1`, [id, tga]);
    expect((await waitingReviews())[0].icon).toBe(tga.toString("base64"));
  });

  it("counts what the version was built from: the takes live when it was pressed, not those cut since", async () => {
    await take(second, "review-test-recut", { current: false });
    await take(second, "review-test-recut", { version: 2, ago: "10 minutes" });
    await take(second, "review-test-later", { ago: "10 minutes" });
    const id = await waiting();
    expect((await waitingReviews())[0].pending.count).toBe(1);
    expect((await waitingLines(id))?.changes.map((c) => [c.file, c.version])).toEqual([["review-test-recut", 1]]);
  });

  it("counts a queued version from when its build started, not when it was pressed", async () => {
    await take(second, "review-test-while-queued", { ago: "40 minutes" });
    await take(second, "review-test-after-start", { ago: "10 minutes" });
    const id = await waiting("places", "20 minutes");
    expect((await waitingLines(id))?.changes.map((c) => c.file)).toEqual(["review-test-while-queued"]);
  });

  describe("from the takes its build recorded", () => {
    const recorded = (versions: Record<string, number>) =>
      JSON.stringify(Object.fromEntries(Object.entries(versions).map(([file, version]) => [file, { version, sha256: `${file}-v${version}` }])));
    const record = (id: string, versions: Record<string, number>) =>
      asSystem.query(`update "release_run" set "takes" = $2 where "id" = $1`, [id, recorded(versions)]);
    const listed = async (id: string) => {
      const playersHave = await systemRows<{ id: string }>(
        `insert into "release_run" ("teamId", "section", "lang", "state", "createdAt", "startedAt", "finishedAt")
         values ($1, 'places', 'frFR', 'done', now() - interval '3 hours', now() - interval '3 hours', now() - interval '3 hours') returning "id"`,
        [second],
      );
      return playersHave[0].id;
    };

    beforeEach(async () => {
      await take(second, "review-test-kept");
      await take(second, "review-test-recut", { current: false });
      await take(second, "review-test-recut", { version: 2 });
      await take(second, "review-test-new");
      await take(second, "review-test-since", { current: false });
      await take(second, "review-test-since", { version: 2, ago: "10 minutes" });
      // Live before the build, which left it out: no line names it any more.
      await take(second, "review-test-unnamed");
    });

    it("counts and lists the lines whose take players do not have, at the version built, marking one recut since", async () => {
      await record(await listed(""), { "review-test-kept": 1, "review-test-recut": 1 });
      const id = await waiting();
      await record(id, { "review-test-kept": 1, "review-test-recut": 2, "review-test-new": 1, "review-test-since": 1 });
      expect((await waitingReviews())[0].pending.count).toBe(3);
      const lines = await waitingLines(id);
      expect(lines?.changes.map((c) => [c.file, c.version, c.kind, c.current ?? null]).sort()).toEqual([
        ["review-test-new", 1, "new", null],
        ["review-test-recut", 2, "new", null],
        ["review-test-since", 1, "new", 2],
      ]);
    });

    it("counts every line it holds when players have none of the team's pack", async () => {
      const id = await waiting();
      await record(id, { "review-test-kept": 1, "review-test-new": 1 });
      expect((await waitingLines(id))?.changes.map((c) => c.file).sort()).toEqual(["review-test-kept", "review-test-new"]);
    });

    it("counts a version put back as such", async () => {
      await record(await listed(""), { "review-test-recut": 2 });
      const id = await waiting();
      await record(id, { "review-test-recut": 1 });
      expect((await waitingLines(id))?.changes).toEqual([expect.objectContaining({ file: "review-test-recut", version: 1, kind: "restored" })]);
    });

    it("counts from the takes live when the build started where the release players have recorded none", async () => {
      await listed("");
      const id = await waiting();
      await record(id, { "review-test-new": 1 });
      expect((await waitingLines(id))?.changes.map((c) => c.file).sort()).toEqual([
        "review-test-kept", "review-test-new", "review-test-recut", "review-test-since", "review-test-unnamed",
      ]);
    });
  });

  it("shows an approved version as being listed", async () => {
    await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    const id = await waiting();
    await approve(id, owner.id);
    expect(await waitingReviews()).toEqual([expect.objectContaining({ id, approving: true })]);
  });

  it("tells how far the active run is, and how many runs an approved version waits behind", async () => {
    const id = await waiting();
    const active = await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    await updateRun(active.id, { state: "running", step: "publish, step 9 of 9" });
    await asTeam("frFR", fr.team, () => startRun("quests", "frFR", presser.id));
    await approve(id, owner.id);
    const dir = join(shared, "release-runs", active.id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "heartbeat"), "");
    writeFileSync(join(dir, "log"), "  100/415 blobs\n  200/415 blobs\n");
    expect(await releaseQueue()).toEqual({
      active: expect.objectContaining({
        id: active.id, kind: "release", section: "bosses", lang: "frFR",
        progress: { at: 9, of: 9, files: { done: 200, of: 415 } },
      }),
      ahead: { [id]: 2 },
    });
  });

  it("starts no queued run when the queue is read", async () => {
    const active = await asTeam("frFR", fr.team, () => startRun("bosses", "frFR", presser.id));
    await asTeam("frFR", fr.team, () => startRun("quests", "frFR", presser.id));
    await updateRun(active.id, { state: "failed", error: "x" });
    expect((await releaseQueue()).active).toBeNull();
    expect(droplet.startDropletRun).not.toHaveBeenCalled();
    expect(encode.encodeMissingForPack).not.toHaveBeenCalled();
  });

  it("counts a waiting version from its team's last release that brought players up to date", async () => {
    await asSystem.query(
      `insert into "release_run" ("teamId", "section", "lang", "state", "createdAt", "finishedAt")
       values ($1, 'places', 'frFR', 'unchanged', now() - interval '2 hours', now() - interval '2 hours'),
              ($2, 'places', 'frFR', 'done', now() - interval '30 minutes', now() - interval '30 minutes')`,
      [second, fr.team],
    );
    const id = await waiting();
    const [{ since }] = await systemRows<{ since: Date }>(
      `select max("createdAt") as "since" from "release_run" where "teamId" = $1 and "state" = 'unchanged'`, [second],
    );
    expect((await waitingReviews())[0].pending.since).toBe(since.toISOString());
    expect((await waitingLines(id))?.since).toBe(since.toISOString());
  });

  it("lists a team's pack once approved, and not once delisted", async () => {
    const id = await waiting();
    exits((await approve(id, owner.id)).id, 0, "==> promoted 1.0.0: SpokenPlacesAudio_frFR_second\n");
    await syncActive();
    expect(await waitingCount()).toBe(0);
    expect(await liveTeamPacks()).toEqual([
      expect.objectContaining({ team: expect.objectContaining({ id: second }), lang: "frFR", section: "places", version: "1.0.0" }),
    ]);
    const delist = await delistPack(second, "frFR", "places", owner.id);
    exits(delist.id, 0, "==> delisted SpokenPlacesAudio_frFR_second\n");
    await syncActive();
    expect(await liveTeamPacks()).toEqual([]);
  });

  it("does not list a pack whose delisting was pressed while its listing ran, and took it off after", async () => {
    await asSystem.query(
      `insert into "release_run" ("teamId", "section", "lang", "state", "kind", "createdAt", "finishedAt")
       values ($1, 'places', 'frFR', 'done', 'release', now() - interval '2 hours', now() - interval '1 hour'),
              ($1, 'places', 'frFR', 'done', 'delist', now() - interval '90 minutes', now() - interval '30 minutes')`,
      [second],
    );
    expect(await liveTeamPacks()).toEqual([]);
  });
});

describe("delistPack", () => {
  it("queues a delisting of the team's pack in the section and language", async () => {
    const run = await delistPack(second, "frFR", "quests", owner.id);
    expect(run).toMatchObject({ kind: "delist", teamId: second, section: "quests", lang: "frFR" });
    expect(droplet.startDropletRun.mock.calls[0][0]).toMatchObject({ kind: "delist", section: "quests", lang: "frFR", teamSlug: slug });
  });

  it("does not delist an official team's pack", async () => {
    await expect(delistPack(fr.team, "frFR", "places", owner.id)).rejects.toMatchObject({ status: 409 });
  });
});
