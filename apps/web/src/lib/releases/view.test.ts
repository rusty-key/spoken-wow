import { expect, it, vi } from "vitest";

const runs = vi.hoisted(() => {
  const run = (section: string, state: string) => ({
    id: section, teamId: "ours", section, lang: "enUS", state, kind: "release", version: "1.0.0", error: null, step: "publish",
    createdAt: new Date(0), finishedAt: null, requestedBy: null, githubUrl: null, reviewNote: null,
  });
  return { active: run("stories", "running"), settled: [run("stories", "done"), run("quests", "done")] };
});
vi.mock("@/lib/teams/store", () => ({ ownerOrAll: async () => "ours" }));
vi.mock("@/lib/users/store", () => ({ namesOf: async () => new Map() }));
vi.mock("./droplet", () => ({ readDropletRun: async () => null, hasPackDiff: async () => false, runsOnDroplet: () => true }));
vi.mock("./pending", () => ({ pendingBySection: async () => ({}) }));
vi.mock("./store", () => ({ recentRuns: async () => runs.settled, lastDoneRuns: async () => runs.settled }));
vi.mock("./sync", () => ({ syncActive: async () => runs.active }));

import { releaseView } from "./view";

it("names no run of a section the viewer may not release, even their own team's", async () => {
  const view = await releaseView("enUS", ["quests"]);
  expect(view.active).toEqual({ own: false, section: null, lang: "enUS", state: "running" });
  expect(JSON.stringify(view)).not.toContain("stories");
  expect(view.recent.map((run) => run.section)).toEqual(["quests"]);
});

it("shows them all to whoever may release them", async () => {
  const view = await releaseView("enUS", ["quests", "stories"]);
  expect(view.active).toMatchObject({ own: true, section: "stories" });
  expect(Object.keys(view.released)).toEqual(["stories", "quests"]);
});
