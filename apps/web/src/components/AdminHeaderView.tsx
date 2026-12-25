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

export type AdminTab = "dashboard" | "team" | "release" | "storage" | "import";

export type BackTab = "users" | "teams" | "team-releases" | "packs" | "downloads" | "agreements" | "voice-effects" | "infill";

const ADMIN_PATHS: Record<AdminTab, string> = {
  dashboard: "/admin/dashboard",
  team: "/admin",
  release: "/admin/release",
  storage: "/admin/storage",
  import: "/admin/import",
};

/** Site administration has no language or team in its address: it spans all of them. */
const BACK_PATHS: Record<BackTab, string> = {
  users: "/back",
  teams: "/back/teams",
  "team-releases": "/back/team-releases",
  packs: "/back/packs",
  downloads: "/back/downloads",
  agreements: "/back/agreements",
  "voice-effects": "/back/voice-effects",
  infill: "/back/infill",
};

type TabLink = { href: string; label: string; current: boolean; count?: { value: number; title: string } };

function HeaderShell({
  badge,
  title,
  description,
  tabs,
  label,
}: {
  badge: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  tabs: TabLink[];
  label: string;
}) {
  return (
    <div className="from-primary/7 border-b bg-gradient-to-b to-transparent">
      <Contained className="pt-6">
        <span className="border-primary/35 bg-primary/10 text-primary-ink rounded-md border px-2 py-0.5 font-mono text-xs">
          {badge}
        </span>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        {description && <p className="text-muted-foreground mt-1 max-w-[65ch] text-sm">{description}</p>}
        {/* Scrolls rather than wraps on a phone: five tabs and a count are wider than one. */}
        <nav aria-label={label} className="mt-5 flex gap-1 overflow-x-auto">
          {tabs.map((item) => (
            <LocaleLink
              key={item.href}
              href={item.href}
              aria-current={item.current ? "page" : undefined}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-sm font-medium sm:px-3",
                item.current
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

/** `team` is the team acted as: a language can have more than one. */
export default function AdminHeaderView({
  lang,
  team,
  tab,
  description,
}: {
  lang: Lang;
  team: ActingTeamName | undefined;
  tab: AdminTab;
  description?: React.ReactNode;
}) {
  const t = useUiText().admin;
  const labels: Record<AdminTab, string> = {
    dashboard: t.tabs.dashboard,
    team: t.tabs.team,
    release: t.tabs.release,
    storage: t.tabs.storage,
    import: t.tabs.import,
  };
  const tabs = (Object.keys(ADMIN_PATHS) as AdminTab[]).map((each) => ({
    href: ADMIN_PATHS[each],
    label: labels[each],
    current: each === tab,
  }));
  const title = team ? (
    <>
      {team.name}
      <span className="text-muted-foreground font-normal"> · {langName(lang)}</span>
    </>
  ) : (
    fill(t.teamTitle, { lang: langName(lang) })
  );
  return <HeaderShell badge={lang} title={title} description={description} tabs={tabs} label={t.tabsLabel} />;
}

/**
 * `pendingPacks` and `pendingReleases` are a review page's own count, fresher than the one the
 * header was given when the page first loaded; each replaces that one, so the badges agree with it.
 */
export function BackHeaderView({
  tab,
  description,
  pendingPacks: fresh,
  pendingReleases: freshReleases,
}: {
  tab: BackTab;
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
  const t = useUiText().admin;
  const labels: Record<BackTab, string> = {
    users: t.tabs.users,
    teams: t.tabs.teams,
    "team-releases": t.tabs.teamReleases,
    packs: t.tabs.packs,
    downloads: t.tabs.downloads,
    agreements: t.tabs.agreements,
    "voice-effects": t.tabs.voiceEffects,
    infill: t.tabs.infill,
  };
  const titles: Record<BackTab, string> = { ...labels, packs: t.tabs.packsTitle };
  const counts: Partial<Record<BackTab, { value: number; title: string }>> = {
    "team-releases": releasesWaiting(freshReleases ?? knownReleases),
    packs: packsWaiting(fresh ?? known),
  };
  const tabs = (Object.keys(BACK_PATHS) as BackTab[]).map((each) => ({
    href: BACK_PATHS[each],
    label: labels[each],
    current: each === tab,
    count: counts[each],
  }));
  return (
    <HeaderShell badge={t.everyLanguage} title={titles[tab]} description={description} tabs={tabs} label={t.tabsLabel} />
  );
}
