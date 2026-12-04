import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import LocaleLink from "@/components/LocaleLink";
import { Contained } from "@/components/Width";
import { downloadTotals } from "@/lib/downloads/store";
import { COUNTS, downloadsView, QUEST_FOLDERS, SECTIONS, type LanguageRow, type Period } from "@/lib/downloads/view";
import { langName, langTag, type Lang } from "@/lib/lang";
import { pageLang, readingLang } from "@/lib/lang-server";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Downloads · Spoken" };

export const dynamic = "force-dynamic";

const DAY_MS = 24 * 3_600_000;
const PERIOD_MS: Record<Period, number> = { day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS, total: Infinity };
function Count({ value, title, tag }: { value: number; title?: string; tag: string }) {
  return (
    <td title={title} className={cn("py-2 pl-4 text-right tabular-nums", value === 0 && "text-muted-foreground/60")}>
      {value.toLocaleString(tag)}
    </td>
  );
}

function Language({ row }: { row: LanguageRow }) {
  return (
    <th scope="row" className="py-2 pr-4 text-left font-normal">
      {langName(row.lang as Lang)}
      {row.team && <span className="text-muted-foreground ml-2 text-xs">{row.team}</span>}
    </th>
  );
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  const lang = await pageLang(params);
  const reading = await readingLang(lang);
  const words = await uiText(reading);
  const tag = langTag(reading);
  const t = words.admin.downloads;
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) notFound();

  const { rows, since } = await downloadTotals();
  const asked = (await searchParams).period;
  const period: Period = COUNTS.find((p) => p === asked) ?? "week";
  // A period that reaches back before the first counted hour holds less than its name says.
  const short = since !== null && PERIOD_MS[period] > Date.now() - since.getTime();
  const { zips, languages } = downloadsView(rows);
  languages.sort((a, b) => b.sections.quests[period] - a.sections.quests[period] || a.lang.localeCompare(b.lang));
  const head = "text-muted-foreground border-b text-xs font-medium";

  return (
    <main className="pb-36">
      <BackHeaderView tab="downloads" description={t.lede} />
      <Contained className="pt-6">
        {!since ? (
          <p className="text-muted-foreground text-sm">{t.empty}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <nav aria-label={t.period} className="bg-muted/40 inline-flex rounded-lg border p-0.5">
                {COUNTS.map((p) => (
                  <LocaleLink
                    key={p}
                    href={`/back/downloads?period=${p}`}
                    aria-current={p === period ? "page" : undefined}
                    className={cn(
                      "rounded-md px-3 py-1 text-sm font-medium transition-colors",
                      p === period
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {t[p]}
                  </LocaleLink>
                ))}
              </nav>
              {short && (
                <p className="text-muted-foreground text-xs">{fill(t.since, { date: since.toLocaleDateString(tag, { dateStyle: "medium", timeZone: "UTC" }) })}</p>
              )}
            </div>

            <section className="mt-10">
              <h2 className="text-base font-semibold">{t.addonsHeading}</h2>
              <table className="mt-3 w-full max-w-xs text-sm">
                <thead className={head}>
                  <tr>
                    <th className="py-2 pr-4 text-left font-medium">{t.version}</th>
                    <th className="py-2 pl-4 text-right font-medium">{t[period]}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {zips.map((zip) => (
                    <tr key={zip.path}>
                      <th scope="row" className="py-2 pr-4 text-left font-normal tabular-nums">
                        {zip.product === "spoken" ? zip.version : `${zip.product} ${zip.version}`}
                      </th>
                      <Count value={zip[period]} tag={tag} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="mt-12">
              <h2 className="text-base font-semibold">{t.packsHeading}</h2>
              <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm">{t.packsLede}</p>
              <div className="mt-3 max-w-3xl overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead className={head}>
                    <tr>
                      <th className="py-2 pr-4 text-left font-medium">{t.language}</th>
                      {SECTIONS.map((s) => (
                        <th key={s} className="w-28 py-2 pl-4 text-right font-medium">
                          {words.dashboard.sections[s]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {languages.map((row) => (
                      <tr key={`${row.lang}/${row.team ?? ""}`} className="hover:bg-muted/30">
                        <Language row={row} />
                        {SECTIONS.map((s) => (
                          <Count
                            key={s}
                            tag={tag}
                            value={row.sections[s][period]}
                            title={
                              s === "quests"
                                ? QUEST_FOLDERS.filter((f) => row.questFolders[f])
                                    .map((f) => `${t.folders[f]} ${row.questFolders[f]![period].toLocaleString(tag)}`)
                                    .join(" · ")
                                : undefined
                            }
                          />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </Contained>
    </main>
  );
}
