import { describe, expect, it, vi } from "vitest";

import { analyticsAccess, fetchHourly, queryFilter } from "./cloudflare";

const access = { token: "t", zoneId: "z" };
const since = new Date("2026-12-03T13:00:00Z");
const until = new Date("2026-12-04T12:30:00Z");

function answering(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe("analyticsAccess", () => {
  it("needs both the token and the zone", () => {
    expect(analyticsAccess({ CLOUDFLARE_ANALYTICS_TOKEN: "t", CLOUDFLARE_ZONE_ID: "z" })).toEqual(access);
    expect(analyticsAccess({ CLOUDFLARE_ANALYTICS_TOKEN: "t" })).toBeNull();
    expect(analyticsAccess({ CLOUDFLARE_ZONE_ID: " " })).toBeNull();
  });
});

describe("queryFilter", () => {
  it("asks for the manifests, and the zips only when there are any", () => {
    const or = (f: Record<string, unknown>) => (f.AND as Record<string, unknown>[]).at(-1)!.OR;
    expect(or(queryFilter(since, until, []))).toEqual([{ clientRequestPath_like: "/packs/%.json" }]);
    expect(or(queryFilter(since, until, ["/blobs/a"]))).toEqual([
      { clientRequestPath_like: "/packs/%.json" },
      { clientRequestPath_in: ["/blobs/a"] },
    ]);
  });
});

describe("fetchHourly", () => {
  it("turns Cloudflare's groups into hourly counts per path", async () => {
    const fetchImpl = answering({
      data: {
        viewer: {
          zones: [
            {
              httpRequestsAdaptiveGroups: [
                { count: 4, dimensions: { datetimeHour: "2026-12-04T10:00:00Z", clientRequestPath: "/packs/P/1.json" } },
              ],
            },
          ],
        },
      },
    });
    expect(await fetchHourly(access, since, until, [], fetchImpl)).toEqual([
      { path: "/packs/P/1.json", hour: "2026-12-04T10:00:00Z", requests: 4 },
    ]);
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({ Authorization: "Bearer t" });
  });

  it("throws on Cloudflare's errors and on a zone the token cannot read", async () => {
    await expect(fetchHourly(access, since, until, [], answering({ data: null, errors: [{ message: "no" }] }))).rejects.toThrow("no");
    await expect(fetchHourly(access, since, until, [], answering({ data: { viewer: { zones: [] } } }))).rejects.toThrow("cannot read");
    await expect(fetchHourly(access, since, until, [], answering({}, 403))).rejects.toThrow("HTTP 403");
  });
});
