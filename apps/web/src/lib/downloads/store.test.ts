/**
 * Needs DATABASE_URL and migrations applied.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { closeDb, db } from "@/lib/db";

import { downloadTotals, pullDownloads, saveHours } from "./store";

const pack = `SpokenTestAudio_${crypto.randomUUID().slice(0, 8)}`;
const manifest = `/packs/${pack}/20261201T000000Z.json`;
const sha = crypto.randomUUID().replaceAll("-", "").repeat(2);
const zip = `/blobs/${sha}`;
const now = new Date("2026-12-04T12:30:00Z");

afterEach(async () => {
  await db().query(`delete from "channel_download" where "path" = any($1::text[])`, [[manifest, zip]]);
});

afterAll(async () => {
  await closeDb();
});

const mine = async () => (await downloadTotals(now)).filter((r) => r.path === manifest || r.path === zip);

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
    expect(await mine()).toMatchObject([{ path: manifest, day: 1, week: 11, month: 111, total: 1111, firstHour: "2026-09-01T11:00:00.000Z" }]);
  });
});

describe("pullDownloads", () => {
  it("asks Cloudflare for the last day's manifests and the index's zips, and labels the zips", async () => {
    let filter: { AND: Record<string, unknown>[] } | undefined;
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.endsWith("index-v2.json")) {
        const signed = JSON.stringify({ addons: { spoken: [{ version: "3.13.2", sha256: sha, size: 1 }] } });
        return new Response(JSON.stringify({ signed, sig: "" }));
      }
      filter = JSON.parse(init!.body as string).variables.filter;
      const group = (path: string, count: number) => ({ count, dimensions: { datetimeHour: "2026-12-04T09:00:00Z", clientRequestPath: path } });
      return new Response(JSON.stringify({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [group(manifest, 3), group(zip, 2)] }] } } }));
    }) as typeof fetch;

    expect(await pullDownloads(now, { token: "t", zoneId: "z" }, fetchImpl)).toBe(2);
    expect(filter!.AND[1]).toEqual({ datetime_geq: "2026-12-03T13:00:00.000Z", datetime_lt: now.toISOString() });
    expect(filter!.AND[3]).toEqual({ OR: [{ clientRequestPath_like: "/packs/%.json" }, { clientRequestPath_in: [zip] }] });
    expect(await mine()).toMatchObject([
      { path: zip, label: "spoken 3.13.2", total: 2 },
      { path: manifest, label: null, total: 3 },
    ]);
  });

  it("pulls nothing without a token", async () => {
    expect(await pullDownloads(now, null)).toBe(0);
  });
});
