import { beforeEach, describe, expect, it, vi } from "vitest";

const { releasable, canRelease, findRun, actingTeam, readReport } = vi.hoisted(() => ({
  canRelease: vi.fn(),
  releasable: vi.fn(),
  findRun: vi.fn(),
  actingTeam: vi.fn(),
  readReport: vi.fn(),
}));

vi.mock("@/lib/lang-server", () => ({ langParam: async () => ({ lang: "esMX", denied: null }) }));
vi.mock("@/lib/generation/authz", () => ({ requireCapability: canRelease }));
vi.mock("@/lib/grants/store", () => ({ viewerOf: async () => null }));
vi.mock("@/lib/releases/access", () => ({ releasableSections: releasable }));
vi.mock("@/lib/releases/store", () => ({ runById: findRun }));
vi.mock("@/lib/teams/store", () => ({ ownerOrAll: actingTeam }));
vi.mock("@/lib/releases/droplet", () => ({ readPackDiff: readReport }));

import { GET } from "./route";

const run = { id: "run", teamId: "first", lang: "esMX", kind: "release", section: "quests", state: "failed" };
const download = () => GET(new Request("http://x/api/releases/run/pack-diff?lang=esMX"), {
  params: Promise.resolve({ id: run.id }),
});

describe("downloading a release's pack changes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    canRelease.mockResolvedValue({ denied: null });
    releasable.mockResolvedValue(["quests"]);
    findRun.mockResolvedValue(run);
    actingTeam.mockResolvedValue(run.teamId);
    readReport.mockResolvedValue("missing 42-accept");
  });

  it("sends the saved report to the release's team", async () => {
    const response = await download();
    expect(canRelease).toHaveBeenCalledWith("admin", "esMX");
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toContain("pack-diff-quests-esMX.txt");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toBe("missing 42-accept");
  });

  it("does not read a report for a different team, a running release, a section not theirs to release, or a denied request", async () => {
    actingTeam.mockResolvedValueOnce("second");
    expect((await download()).status).toBe(404);
    findRun.mockResolvedValueOnce({ ...run, state: "running" });
    expect((await download()).status).toBe(404);
    releasable.mockResolvedValueOnce(["places"]);
    expect((await download()).status).toBe(404);
    canRelease.mockResolvedValueOnce({ denied: new Response(null, { status: 403 }) });
    expect((await download()).status).toBe(403);
    expect(readReport).not.toHaveBeenCalled();
  });

  it("returns 404 for a release that has no comparison", async () => {
    readReport.mockResolvedValue(null);
    expect((await download()).status).toBe(404);
  });
});
