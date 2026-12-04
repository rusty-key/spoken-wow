import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import { Contained } from "@/components/Width";
import { downloadTotals } from "@/lib/downloads/store";
import { downloadsView, type Counts } from "@/lib/downloads/view";
import { pageLang, readingLang } from "@/lib/lang-server";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";

export const metadata: Metadata = { title: "Downloads · Spoken" };

export const dynamic = "force-dynamic";

const COLUMNS = ["day", "week", "month", "total"] as const;

function Numbers({ counts }: { counts: Counts }) {
  return COLUMNS.map((k) => (
    <td key={k} className="px-3 py-2 text-right tabular-nums">
      {counts[k].toLocaleString("en-US")}
    </td>
  ));
}

export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  const reading = await readingLang(lang);
  const t = (await uiText(reading)).admin.downloads;
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) notFound();

  const totals = await downloadTotals();
  const { zips, packs } = downloadsView(totals);
  const since = totals.reduce<string | null>((min, r) => (min && min < r.firstHour ? min : r.firstHour), null);
  const head = (first: string) => (
    <thead className="text-muted-foreground border-b text-left text-xs">
      <tr>
        <th className="px-3 py-2 font-medium">{first}</th>
        {COLUMNS.map((k) => (
          <th key={k} className="px-3 py-2 text-right font-medium">
            {t[k]}
          </th>
        ))}
      </tr>
    </thead>
  );

  return (
    <main className="pb-36">
      <BackHeaderView tab="downloads" description={t.lede} />
      <Contained className="pt-6">
        {totals.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t.empty}</p>
        ) : (
          <>
            {since && <p className="text-muted-foreground text-sm">{fill(t.since, { date: since.slice(0, 10) })}</p>}
            <h2 className="mt-8 text-lg font-semibold">{t.addonsHeading}</h2>
            <p className="text-muted-foreground mt-1 text-sm">{t.addonsLede}</p>
            <table className="mt-3 w-full text-sm">
              {head(t.version)}
              <tbody>
                {zips.map((zip) => (
                  <tr key={zip.path} className="border-b last:border-0">
                    <td className="px-3 py-2 font-mono">{zip.label}</td>
                    <Numbers counts={zip} />
                  </tr>
                ))}
              </tbody>
            </table>
            <h2 className="mt-10 text-lg font-semibold">{t.packsHeading}</h2>
            <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm">{t.packsLede}</p>
            <table className="mt-3 w-full text-sm">
              {head(t.pack)}
              {packs.map((pack) => (
                <tbody key={pack.id} className="border-b last:border-0">
                  <tr>
                    <td className="px-3 py-2 font-mono font-medium">{pack.id}</td>
                    <Numbers counts={pack} />
                  </tr>
                  {pack.revs.map((rev) => (
                    <tr key={rev.rev} className="text-muted-foreground">
                      <td className="py-1 pr-3 pl-8 font-mono text-xs">{rev.rev}</td>
                      <Numbers counts={rev} />
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </>
        )}
      </Contained>
    </main>
  );
}
