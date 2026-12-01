"use client";

import { useEffect } from "react";

import { usePendingPacks, usePendingReleases } from "@/components/GrantsProvider";
import LocaleLink from "@/components/LocaleLink";
import PendingCount, { packsWaiting, releasesWaiting } from "@/components/PendingCount";
import { useUiText } from "@/components/UiTextProvider";
import { Contained } from "@/components/Width";
import { langName, type Lang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import type { ActingTeamName } from "@/lib/teams/store";
import { cn } from "@/lib/utils";

export type AdminTab =
  | "dashboard"
  | "team"
  | "release"
  | "storage"
  | "import"
  | "users"
  | "teams"
  | "team-releases"
  | "packs";

const PATHS: Record<AdminTab, string> = {
  dashboard: "/admin/dashboard",
  team: "/admin",
  release: "/admin/release",
  storage: "/admin/storage",
  import: "/admin/import",
  users: "/admin/users",
  teams: "/admin/teams",
  "team-releases": "/admin/team-releases",
  packs: "/admin/packs",
};

/**
 * The top of every admin page: which language and team it acts on, which the header's switch
 * picks, and the tabs.
 *
 * `lang` is null for the site admin's pages that span every language. `teams` names the team
 * acted as in each administered language, since a language can have more than one.
 *
 * `pendingPacks` and `pendingReleases` are a review page's own count, fresher than the one the
 * header was given when the page first loaded; each replaces that one, so the badges agree with it.
 */
export default function AdminHeaderView({
  lang,
  teams,
  global,
  tab,
  description,
  pendingPacks: fresh,
  pendingReleases: freshReleases,
}: {
  lang: Lang | null;
  teams: Partial<Record<Lang, ActingTeamName>>;
  global: boolean;
  tab: AdminTab;
  description?: React.ReactNode;
  pendingPacks?: number;
  pendingReleases?: number;
}) {
  const [known, setPendingPacks] = usePendingPacks();
  const [knownReleases, setPendingReleases] = usePendingReleases();
  useEffect(() => {
    if (fresh !== undefined) setPendingPacks(fresh);
  }, [fresh, setPendingPacks]);
  useEffect(() => {
    if (freshReleases !== undefined) setPendingReleases(freshReleases);
  }, [freshReleases, setPendingReleases]);
  const pendingPacks = fresh ?? known;
  const pendingReleases = freshReleases ?? knownReleases;
  const t = useUiText().admin;

  const tabs: { tab: AdminTab; label: string; count?: { value: number; title: string } }[] = [
    { tab: "dashboard", label: t.tabs.dashboard },
    { tab: "team", label: t.tabs.team },
    { tab: "release", label: t.tabs.release },
    { tab: "storage", label: t.tabs.storage },
    { tab: "import", label: t.tabs.import },
    ...(global
      ? [
          { tab: "users" as const, label: t.tabs.users },
          { tab: "teams" as const, label: t.tabs.teams },
          { tab: "team-releases" as const, label: t.tabs.teamReleases, count: releasesWaiting(pendingReleases) },
          { tab: "packs" as const, label: t.tabs.packs, count: packsWaiting(pendingPacks) },
        ]
      : []),
  ];

  return (
    <div className="from-primary/7 border-b bg-gradient-to-b to-transparent">
      <Contained className="pt-6">
        <div>
          <span className="border-primary/35 bg-primary/10 text-primary-ink rounded-md border px-2 py-0.5 font-mono text-xs">
            {lang ?? t.everyLanguage}
          </span>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">
            <Title lang={lang} team={lang && teams[lang]} tab={tab} />
          </h1>
          {description && <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm">{description}</p>}
        </div>
        {/* Scrolls rather than wraps on a phone: five tabs and a count are wider than one. */}
        <nav aria-label={t.tabsLabel} className="mt-5 flex gap-1 overflow-x-auto">
          {tabs.map((item) => (
            <LocaleLink
              key={item.tab}
              href={PATHS[item.tab]}
              aria-current={item.tab === tab ? "page" : undefined}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-sm font-medium sm:px-3",
                item.tab === tab
                  ? "border-primary text-foreground"
                  : "text-muted-foreground hover:text-foreground border-transparent",
              )}
            >
              {item.label}
              {item.count !== undefined && <PendingCount {...item.count} />}
            </LocaleLink>
          ))}
        </nav>
      </Contained>
    </div>
  );
}

function Title({ lang, team, tab }: { lang: Lang | null; team: ActingTeamName | null | undefined; tab: AdminTab }) {
  const t = useUiText().admin;
  if (!lang) {
    const siteWide: Record<AdminTab, string> = {
      dashboard: t.tabs.dashboard,
      team: t.tabs.team,
      users: t.tabs.users,
      release: t.tabs.release,
      storage: t.tabs.storage,
      import: t.tabs.import,
      teams: t.tabs.teams,
      "team-releases": t.tabs.teamReleases,
      packs: t.tabs.packsTitle,
    };
    return siteWide[tab];
  }
  if (!team) return fill(t.teamTitle, { lang: langName(lang) });
  return (
    <>
      {team.name}
      <span className="text-muted-foreground font-normal"> · {langName(lang)}</span>
    </>
  );
}
