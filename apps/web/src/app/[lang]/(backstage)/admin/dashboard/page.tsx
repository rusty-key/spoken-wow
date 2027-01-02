import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader, { AdminElsewhere } from "@/components/AdminHeader";
import TeamDashboard from "@/components/TeamDashboard";
import { Contained } from "@/components/Width";
import { adminLang } from "@/lib/admin/acted-lang";
import { dashboard } from "@/lib/admin/dashboard";
import { viewerOf } from "@/lib/grants/store";
import { langName } from "@/lib/lang";
import { can, isAdmin, langsWhere, type Capability } from "@/lib/permissions";
import { queuesOf, triages } from "@/lib/reports/reports";
import { releasableSections } from "@/lib/releases/access";
import { currentSession } from "@/lib/session";
import { readingLang } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { fill } from "@/lib/site-text/format";

export const metadata: Metadata = { title: "Dashboard · Spoken" };

export const dynamic = "force-dynamic";

/**
 * What waits in the page's language, each count linking to the page that handles it. Gated like
 * /admin, a 404 for anybody who is admin nowhere.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ lang?: string }>;
}) {
  const session = await currentSession();
  const viewer = await viewerOf(session);
  const administered = langsWhere(viewer, "admin");
  if (!session || !viewer || administered.length === 0) notFound();

  const lang = await adminLang(params, await searchParams, "/admin/dashboard");
  const reading = await readingLang(lang);
  if (!administered.includes(lang)) return <AdminElsewhere lang={lang} reading={reading} tab="dashboard" />;
  const t = (await uiText(reading)).dashboard;
  const may = (capability: Capability) => can(viewer, capability, lang);

  return (
    <main className="pb-36">
      <AdminHeader
        lang={lang}
        tab="dashboard"
        description={fill(t.lede, { lang: langName(lang) })}
      />
      <Contained className="pt-6">
        <TeamDashboard
          lang={lang}
          data={await dashboard(lang, queuesOf(viewer, lang), await releasableSections(viewer, lang))}
          // A link only where its page would let the viewer in, so none leads to a 404.
          access={{ contributions: may("text"), reports: triages(may), missing: may("edit"), activity: may("admin") }}
        />
      </Contained>
    </main>
  );
}
