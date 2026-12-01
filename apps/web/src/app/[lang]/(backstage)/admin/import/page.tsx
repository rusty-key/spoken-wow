import type { Metadata } from "next";
import { notFound } from "next/navigation";

import AdminHeader from "@/components/AdminHeader";
import ImportPack from "@/components/ImportPack";
import { Contained } from "@/components/Width";
import { viewerOf } from "@/lib/grants/store";
import { readingLang } from "@/lib/lang-server";
import { isAdmin, langsWhere } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { ownersOf } from "@/lib/teams/store";
import { uiText } from "@/lib/ui-text";

export const metadata: Metadata = { title: "Import · Spoken" };

export const dynamic = "force-dynamic";

/** A team admin brings in a quests pack the team built before joining. `?lang=` names the team's language. */
export default async function Page({ params, searchParams }: { params: Promise<{ lang: string }>; searchParams: Promise<{ lang?: string }> }) {
  const session = await currentSession();
  const viewer = await viewerOf(session);
  if (!session || !viewer) notFound();
  const all = langsWhere(viewer, "admin");
  const owners = await ownersOf(all);
  const administered = all.filter((code) => owners.has(code));
  if (administered.length === 0) notFound();

  const { lang: asked } = await searchParams;
  const lang = administered.find((code) => code === asked) ?? administered[0];
  const t = (await uiText(await readingLang((await params).lang))).admin;

  return (
    <main className="pb-36">
      <AdminHeader lang={lang} administered={administered} global={isAdmin(viewer.role)} tab="import" description={t.importLede} />
      <Contained className="pt-6">
        <ImportPack key={lang} lang={lang} />
      </Contained>
    </main>
  );
}
