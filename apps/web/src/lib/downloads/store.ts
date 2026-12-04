import "server-only";

import { db } from "@/lib/db";

import { channelZips } from "./channel";
import { analyticsAccess, fetchHourly, type AnalyticsAccess, type HourCount } from "./cloudflare";

// Each pull asks again for the last day: Cloudflare fills an hour in late, a deploy can skip a
// pull, and a day is the most every plan lets one query span.
const WINDOW_MS = 24 * 3_600_000;

export type LabelledCount = HourCount & { label: string | null };

/** Replaces each row's count for its hour: a later pull of the same hour knows more. */
export async function saveHours(rows: readonly LabelledCount[]): Promise<void> {
  if (rows.length === 0) return;
  await db().query(
    `insert into "channel_download" ("path", "hour", "requests", "label")
     select * from unnest($1::text[], $2::timestamptz[], $3::int[], $4::text[])
     on conflict ("path", "hour") do update
       set "requests" = excluded."requests", "label" = coalesce(excluded."label", "channel_download"."label")`,
    [rows.map((r) => r.path), rows.map((r) => r.hour), rows.map((r) => r.requests), rows.map((r) => r.label)],
  );
}

export async function pullDownloads(
  now = new Date(),
  access: AnalyticsAccess | null = analyticsAccess(),
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  if (!access) return 0;
  const zips = await channelZips(fetchImpl);
  const labels = new Map(zips.map((z) => [z.path, z.label]));
  const since = new Date(Math.floor((now.getTime() - WINDOW_MS) / 3_600_000) * 3_600_000 + 3_600_000);
  const rows = await fetchHourly(access, since, now, [...labels.keys()], fetchImpl);
  await saveHours(rows.map((r) => ({ ...r, label: labels.get(r.path) ?? null })));
  return rows.length;
}

export type PathTotals = {
  path: string;
  label: string | null;
  day: number;
  week: number;
  month: number;
  total: number;
  firstHour: string;
  lastHour: string;
};

export async function downloadTotals(now = new Date()): Promise<PathTotals[]> {
  const { rows } = await db().query<PathTotals>(
    `select "path", max("label") as "label",
            coalesce(sum("requests") filter (where "hour" > $1::timestamptz - interval '24 hours'), 0)::int as "day",
            coalesce(sum("requests") filter (where "hour" > $1::timestamptz - interval '7 days'), 0)::int as "week",
            coalesce(sum("requests") filter (where "hour" > $1::timestamptz - interval '30 days'), 0)::int as "month",
            sum("requests")::int as "total",
            min("hour") as "firstHour", max("hour") as "lastHour"
       from "channel_download"
      group by "path"
      order by "path"`,
    [now.toISOString()],
  );
  return rows.map((r) => ({ ...r, firstHour: new Date(r.firstHour).toISOString(), lastHour: new Date(r.lastHour).toISOString() }));
}
