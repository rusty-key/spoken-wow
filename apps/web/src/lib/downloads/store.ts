import "server-only";

import { db } from "@/lib/db";

import { PERIOD_HOURS, type Counts } from "./view";

import { channelZips } from "./channel";
import { fetchHourly, type AnalyticsAccess, type HourCount } from "./cloudflare";

export const HOUR_MS = 3_600_000;
// Each pull asks again for the last day, since Cloudflare fills an hour in late, and a day is
// the most one query may span.
const WINDOW_MS = 24 * HOUR_MS;
// Cloudflare refuses this zone's counts past 31 days. 30 keeps the oldest query clear of that edge.
const KEPT_MS = 30 * 24 * HOUR_MS;

const hourOf = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;

type LabelledCount = HourCount & { label: string | null };

/** Replaces each row's count for its hour: a later pull of the same hour knows more. */
export async function saveHours(rows: readonly LabelledCount[]): Promise<void> {
  if (rows.length === 0) return;
  await db().query(
    `insert into "channel_download" ("path", "hour", "requests", "label")
     select * from unnest($1::text[], $2::timestamptz[], $3::int[], $4::text[])
     on conflict ("path", "hour") do update
       set "requests" = excluded."requests", "label" = coalesce(excluded."label", "channel_download"."label")
       -- Most of each pull re-reads hours that have not changed: rewriting them only bloats the table.
       where "channel_download"."requests" is distinct from excluded."requests"
          or ("channel_download"."label" is null and excluded."label" is not null)`,
    [rows.map((r) => r.path), rows.map((r) => r.hour), rows.map((r) => r.requests), rows.map((r) => r.label)],
  );
}

async function pullSpan(access: AnalyticsAccess, since: Date, until: Date, labels: Map<string, string>, fetchImpl: typeof fetch): Promise<number> {
  const rows = await fetchHourly(access, since, until, [...labels.keys()], fetchImpl);
  await saveHours(rows.map((r) => ({ ...r, label: labels.get(r.path) ?? null })));
  return rows.length;
}

/**
 * Copies every hour since the newest one saved, and the last day again, a day per query. An empty
 * table, or a site that was down, is filled back as far as Cloudflare keeps the counts.
 */
export async function pullDownloads(access: AnalyticsAccess, now = new Date(), fetchImpl: typeof fetch = fetch): Promise<number> {
  // Spoken's zips are asked for by the paths the index lists now: a version it has dropped is no
  // longer offered to any Manager. Without the index nothing is copied: hours copied without the
  // zips would never be asked for again, and the next pull fills the gap.
  const [zips, { rows }] = await Promise.all([
    channelZips(fetchImpl),
    db().query<{ newest: Date | null }>(`select max("hour") as "newest" from "channel_download"`),
  ]);
  const labels = new Map(zips.map((z) => [z.path, z.label]));
  const floor = hourOf(now.getTime() - KEPT_MS) + HOUR_MS;
  const lastDay = hourOf(now.getTime() - WINDOW_MS) + HOUR_MS;
  let since = Math.max(floor, Math.min(lastDay, rows[0]?.newest?.getTime() ?? floor));
  let saved = 0;
  while (since < now.getTime()) {
    const until = Math.min(since + WINDOW_MS, now.getTime());
    try {
      saved += await pullSpan(access, new Date(since), new Date(until), labels, fetchImpl);
    } catch (error) {
      console.error(`downloads: could not copy ${new Date(since).toISOString()} to ${new Date(until).toISOString()}:`, error);
      // A later day saved past a failed one would start the next pull after it, losing it for
      // good, so the next pull starts here. The oldest day alone is skipped: a refusal at the edge
      // of what Cloudflare keeps would otherwise stop every pull.
      if (since !== floor) break;
    }
    since = until;
  }
  return saved;
}

export type PathTotals = { path: string; label: string | null } & Counts;

/** Every counted path's requests over the last 24 hours, 7 days, 30 days and in all, and the first hour counted. */
export async function downloadTotals(now = new Date()): Promise<{ rows: PathTotals[]; since: Date | null }> {
  const [totals, first] = await Promise.all([
    db().query<PathTotals>(
      `select "path", max("label") as "label",
              coalesce(sum("requests") filter (where "hour" > $1::timestamptz - make_interval(hours => $2)), 0)::int as "day",
              coalesce(sum("requests") filter (where "hour" > $1::timestamptz - make_interval(hours => $3)), 0)::int as "week",
              coalesce(sum("requests") filter (where "hour" > $1::timestamptz - make_interval(hours => $4)), 0)::int as "month",
              sum("requests")::int as "total"
         from "channel_download"
        group by "path"
        order by "path"`,
      [now.toISOString(), PERIOD_HOURS.day, PERIOD_HOURS.week, PERIOD_HOURS.month],
    ),
    db().query<{ since: Date | null }>(`select min("hour") as "since" from "channel_download"`),
  ]);
  return { rows: totals.rows, since: first.rows[0]?.since ?? null };
}
