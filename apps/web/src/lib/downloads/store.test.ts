/**
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { closeDb, db } from "@/lib/db";

import { downloadTotals, pullDownloads, saveHours } from "./store";

const pack = `SpokenTestAudio_${crypto.randomUUID().slice(0, 8)}`;
const manifest = `/packs/${pack}/20261201T000000Z.json`;
const sha = crypto.randomUUID().replaceAll("-", "").repeat(2);
const zip = `/blobs/${sha}`;
const now = new Date("2026-12-04T12:30:00Z");
const access = { token: "t", zoneId: "z" };

afterEach(async () => {
  vi.restoreAllMocks();
  await db().query(`delete from "channel_download" where "path" = any($1::text[])`, [[manifest, zip]]);
});

afterAll(async () => {
  await closeDb();
});

const mine = async () => (await downloadTotals(now)).rows.filter((r) => r.path === manifest || r.path === zip);

describe("saveHours", () => {
  it("replaces an hour pulled again, and keeps a zip's label when a later pull lacks it", async () => {
    await saveHours([{ path: zip, hour: "2026-12-04T10:00:00Z", requests: 2, label: "spoken 3.13.2" }]);
    await saveHours([{ path: zip, hour: "2026-12-04T10:00:00Z", requests: 5, label: null }]);
    expect(await mine()).toMatchObject([{ path: zip, label: "spoken 3.13.2", day: 5, total: 5 }]);
  });
});

describe("downloadTotals", () => {
  it("sums each path over the last day, week, month and in all", async () => {
    await saveHours([
      { path: manifest, hour: "2026-12-04T11:00:00Z", requests: 1, label: null },
      { path: manifest, hour: "2026-12-01T11:00:00Z", requests: 10, label: null },
      { path: manifest, hour: "2026-11-20T11:00:00Z", requests: 100, label: null },
      { path: manifest, hour: "2026-09-01T11:00:00Z", requests: 1000, label: null },
    ]);
    expect(await mine()).toMatchObject([{ path: manifest, day: 1, week: 11, month: 111, total: 1111 }]);
    expect((await downloadTotals(now)).since).toEqual(new Date("2026-09-01T11:00:00Z"));
  });
});

describe("pullDownloads", () => {
  type Filter = { AND: Record<string, unknown>[] };
  function channel(
    groups: (hour: string) => { count: number; dimensions: object }[] | "refused" = () => [],
    index: "up" | "down" = "up",
  ) {
    const filters: Filter[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("index-v2.json")) {
        if (index === "down") return new Response("", { status: 503 });
        const signed = JSON.stringify({ addons: { spoken: [{ version: "3.13.2", sha256: sha, size: 1 }] } });
        return new Response(JSON.stringify({ signed, sig: "" }));
      }
      const filter = JSON.parse(init!.body as string).variables.filter as Filter;
      filters.push(filter);
      const answer = groups((filter.AND[1] as { datetime_geq: string }).datetime_geq);
      if (answer === "refused") return new Response(JSON.stringify({ data: null, errors: [{ message: "too old" }] }));
      return new Response(JSON.stringify({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: answer }] } } }));
    }) as typeof fetch;
    return { fetchImpl, spans: () => filters.map((f) => f.AND[1]), filters };
  }
  const group = (path: string, hour: string, count: number) => ({ count, dimensions: { datetimeHour: hour, clientRequestPath: path } });

  it("fills an empty table a day per query, back 30 days, and labels the zips", async () => {
    const { fetchImpl, spans, filters } = channel((hour) => (hour.startsWith("2026-12-03") ? [group(manifest, hour, 3), group(zip, hour, 2)] : []));
    // Rows of other suites would move the newest hour.
    const { rows } = await db().query(`select count(*)::int as n from "channel_download"`);
    expect(rows[0].n).toBe(0);

    expect(await pullDownloads(access, now, fetchImpl)).toBe(2);
    expect(spans()).toHaveLength(30);
    expect(spans()[0]).toEqual({ datetime_geq: "2026-11-04T13:00:00.000Z", datetime_lt: "2026-11-05T13:00:00.000Z" });
    expect(spans().at(-1)).toEqual({ datetime_geq: "2026-12-03T13:00:00.000Z", datetime_lt: now.toISOString() });
    expect(filters[0]!.AND[3]).toEqual({ OR: [{ clientRequestPath_like: "/packs/%.json" }, { clientRequestPath_in: [zip] }] });
    expect(await mine()).toMatchObject([
      { path: zip, label: "spoken 3.13.2", total: 2 },
      { path: manifest, label: null, total: 3 },
    ]);
  });

  it("asks again for the last day only, once hours are saved", async () => {
    await saveHours([{ path: manifest, hour: "2026-12-04T11:00:00Z", requests: 1, label: null }]);
    const { fetchImpl, spans } = channel();
    await pullDownloads(access, now, fetchImpl);
    expect(spans()).toEqual([{ datetime_geq: "2026-12-03T13:00:00.000Z", datetime_lt: now.toISOString() }]);
  });

  it("goes back to the newest saved hour after the site was down", async () => {
    await saveHours([{ path: manifest, hour: "2026-11-30T05:00:00Z", requests: 1, label: null }]);
    const { fetchImpl, spans } = channel();
    await pullDownloads(access, now, fetchImpl);
    expect(spans()).toHaveLength(5);
    expect(spans()[0]).toEqual({ datetime_geq: "2026-11-30T05:00:00.000Z", datetime_lt: "2026-12-01T05:00:00.000Z" });
  });

  it("skips the oldest day if Cloudflare refuses it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl, spans } = channel((hour) =>
      hour.startsWith("2026-11-04") ? "refused" : hour.startsWith("2026-12-03") ? [group(manifest, hour, 3)] : [],
    );
    await pullDownloads(access, now, fetchImpl);
    expect(spans()).toHaveLength(30);
    expect(await mine()).toMatchObject([{ path: manifest, total: 3 }]);
  });

  it("stops at a later day that fails, so the next pull asks for it again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let down = true;
    const { fetchImpl, spans } = channel((hour) =>
      hour.startsWith("2026-11-20") && down ? "refused" : hour.startsWith("2026-11-1") ? [group(manifest, hour, 1)] : [],
    );
    await pullDownloads(access, now, fetchImpl);
    expect(spans()).toHaveLength(17);
    down = false;
    await pullDownloads(access, now, fetchImpl);
    expect(spans()[17]).toEqual({ datetime_geq: "2026-11-19T13:00:00.000Z", datetime_lt: "2026-11-20T13:00:00.000Z" });
    expect(spans()).toHaveLength(17 + 15);
  });

  it("still counts the packs when the channel index cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await saveHours([{ path: zip, hour: "2026-12-04T11:00:00Z", requests: 1, label: "spoken 3.13.2" }]);
    const { fetchImpl, filters } = channel((hour) => [group(manifest, hour, 4)], "down");
    await pullDownloads(access, now, fetchImpl);
    expect(filters[0]!.AND[3]).toEqual({ OR: [{ clientRequestPath_like: "/packs/%.json" }] });
    expect((await mine()).find((r) => r.path === manifest)).toMatchObject({ total: 4 });
  });
});
