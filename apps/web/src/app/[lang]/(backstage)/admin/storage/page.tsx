import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader, { AdminElsewhere } from "@/components/AdminHeader";
import StoragePanel from "@/components/StoragePanel";
import { Contained } from "@/components/Width";
import { adminLang } from "@/lib/admin/acted-lang";
import { viewerOf } from "@/lib/grants/store";
import { isAdmin, langsWhere } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { readingLang } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { storageView } from "@/lib/storage/view";
import { ownersOf } from "@/lib/teams/store";

export const metadata: Metadata = { title: "Storage · Spoken" };

export const dynamic = "force-dynamic";

/** A repeated query parameter arrives as an array; only its first value counts. */
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** A team's own buckets, for the page's language and the team the header's switch picks there. */
export default async function Page({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: Promise<{ lang?: string; cloudflare?: string | string[]; cloudflare_error?: string | string[] }> }) {
  const session = await currentSession();
  const viewer = await viewerOf(session);
  if (!session || !viewer) notFound();
  const all = langsWhere(viewer, "admin");
  const owners = await ownersOf(all);
  const administered = all.filter((code) => owners.has(code));
  if (administered.length === 0) notFound();

  const query = await searchParams;
  const { cloudflare, cloudflare_error: cloudflareError } = query;
  const lang = await adminLang(params, query, "/admin/storage");
  const reading = await readingLang(lang);
  const global = isAdmin(viewer.role);
  if (!administered.includes(lang)) return <AdminElsewhere lang={lang} reading={reading} global={global} tab="storage" />;
  const t = (await uiText(reading)).admin;

  return (
    <main className="pb-36">
      <AdminHeader
        lang={lang}
        global={global}
        tab="storage"
        description={t.storageLede}
      />
      <Contained className="pt-6">
        <StoragePanel
          key={lang}
          lang={lang}
          initial={await storageView(lang)}
          cloudflare={{ connected: first(cloudflare) === "connected", error: first(cloudflareError)?.slice(0, 300) ?? null }}
        />
      </Contained>
    </main>
  );
}
