import "server-only";

import type { ComponentProps } from "react";

import AdminHeaderView, { type AdminTab } from "@/components/AdminHeaderView";
import { langName, type Lang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { actingTeamNames } from "@/lib/teams/store";
import { uiText } from "@/lib/ui-text";

export type { AdminTab } from "@/components/AdminHeaderView";

/** The view is a client component, so the team it names is read here, on the server. */
export default async function AdminHeader(props: Omit<ComponentProps<typeof AdminHeaderView>, "teams">) {
  return <AdminHeaderView {...props} teams={await actingTeamNames(props.lang ? [props.lang] : [])} />;
}

/**
 * An admin page opened in a language its viewer does not look after: the header's switch moved
 * them here, so the page says so instead of answering 404.
 */
export async function AdminElsewhere({
  lang,
  reading,
  global,
  tab,
}: {
  lang: Lang;
  reading: Lang;
  global: boolean;
  tab: AdminTab;
}) {
  const t = (await uiText(reading)).admin;
  return (
    <main className="pb-36">
      <AdminHeader lang={lang} global={global} tab={tab} description={fill(t.notYours, { lang: langName(lang) })} />
    </main>
  );
}
