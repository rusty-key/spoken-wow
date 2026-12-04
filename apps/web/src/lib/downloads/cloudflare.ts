/**
 * The Manager channel's downloads as Cloudflare's zone analytics count them: requests to
 * packs.spoken.quest answered 200, per hour and path. Only pack manifests and Spoken's zips are
 * asked for. The other blobs are a pack's single files, thousands per install, which count bytes
 * rather than installs and would overflow the query's row limit.
 */
import "server-only";

export const CHANNEL_HOST = "packs.spoken.quest";
export const CHANNEL_URL = `https://${CHANNEL_HOST}/`;

const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
// Cloudflare's cap on rows per query. A day of hours for every pack revision stays far below it;
// reaching it means rows were cut off, so the pull refuses rather than saving short counts.
const LIMIT = 10_000;

export type HourCount = { path: string; hour: string; requests: number };

export type AnalyticsAccess = { token: string; zoneId: string };

/** Null where either is unset: nothing is pulled then. */
export function analyticsAccess(env: Partial<NodeJS.ProcessEnv> = process.env): AnalyticsAccess | null {
  const token = env.CLOUDFLARE_ANALYTICS_TOKEN?.trim();
  const zoneId = env.CLOUDFLARE_ZONE_ID?.trim();
  return token && zoneId ? { token, zoneId } : null;
}

const QUERY = `query ChannelDownloads($zone: String!, $filter: ZoneHttpRequestsAdaptiveGroupsFilter_InputObject!) {
  viewer {
    zones(filter: { zoneTag: $zone }) {
      httpRequestsAdaptiveGroups(limit: ${LIMIT}, filter: $filter, orderBy: [datetimeHour_ASC]) {
        count
        dimensions { datetimeHour clientRequestPath }
      }
    }
  }
}`;

type Group = { count: number; dimensions: { datetimeHour: string; clientRequestPath: string } };
type Answer = {
  data?: { viewer?: { zones?: { httpRequestsAdaptiveGroups?: Group[] }[] } } | null;
  errors?: { message: string }[] | null;
};

export function queryFilter(since: Date, until: Date, zipPaths: readonly string[]): Record<string, unknown> {
  const paths: Record<string, unknown>[] = [{ clientRequestPath_like: "/packs/%.json" }];
  // An empty `_in` matches nothing on some fields and is refused on others: leave it out.
  if (zipPaths.length > 0) paths.push({ clientRequestPath_in: zipPaths });
  return {
    AND: [
      { clientRequestHTTPHost: CHANNEL_HOST },
      { datetime_geq: since.toISOString(), datetime_lt: until.toISOString() },
      // A resumed zip download answers 206 for each part; 200 is one request from the start.
      { edgeResponseStatus: 200 },
      { OR: paths },
    ],
  };
}

export async function fetchHourly(
  access: AnalyticsAccess,
  since: Date,
  until: Date,
  zipPaths: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<HourCount[]> {
  const res = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${access.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { zone: access.zoneId, filter: queryFilter(since, until, zipPaths) } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Cloudflare analytics: HTTP ${res.status}`);
  const answer = (await res.json()) as Answer;
  if (answer.errors?.length) throw new Error(`Cloudflare analytics: ${answer.errors.map((e) => e.message).join("; ")}`);
  const zones = answer.data?.viewer?.zones;
  if (!zones || zones.length === 0) throw new Error("Cloudflare analytics: the token cannot read the zone");
  const groups = zones[0]!.httpRequestsAdaptiveGroups ?? [];
  if (groups.length >= LIMIT) throw new Error(`Cloudflare analytics: ${LIMIT} rows or more, some cut off`);
  return groups.map((g) => ({ path: g.dimensions.clientRequestPath, hour: g.dimensions.datetimeHour, requests: g.count }));
}
