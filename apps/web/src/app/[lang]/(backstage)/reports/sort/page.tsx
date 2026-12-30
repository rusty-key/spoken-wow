import { pageLang, readingLang } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import SortPicker from "@/components/reports/SortPicker";
import { auth } from "@/lib/auth";
import { viewerOf } from "@/lib/grants/store";
import { queuesOf } from "@/lib/reports/reports";
import { queueCounts } from "@/lib/reports/sort";
import { listReports, skippedIds } from "@/lib/reports/store";
import { LINE_SOURCES, type LineSource } from "@/lib/sections";

export const metadata: Metadata = { title: "Sort reports · Spoken" };

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  const t = (await uiText(await readingLang(lang))).reports;
  const session = await auth.api.getSession({ headers: await headers() });
  // The same gate as /reports: these are the same reports, a card at a time.
  const viewer = await viewerOf(session);
  const queues = queuesOf(viewer, lang);
  if (!session || !queues.length) notFound();

  const [open, skipped] = await Promise.all([
    listReports("open", "all", "all", null, lang, queues),
    skippedIds(session.user.id, lang),
  ]);
  const counts = Object.fromEntries(
    LINE_SOURCES.map((source) => [source, queueCounts(open.filter((report) => report.source === source), skipped)]),
  ) as Record<LineSource, { left: number; skipped: number }>;

  return (
    <main className="mx-auto max-w-xl px-4 pt-6 pb-24">
      <h1 className="text-xl font-semibold">{t.sortTitle}</h1>
      <p className="text-muted-foreground mt-1 mb-5 text-sm">{t.sortLede}</p>
      <SortPicker counts={counts} />
    </main>
  );
}
