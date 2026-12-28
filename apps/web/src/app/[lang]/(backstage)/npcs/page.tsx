import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BodySuggestions from "@/components/BodySuggestions";
import NpcEditor from "@/components/NpcEditor";
import { LinkTabs } from "@/components/StatusTabs";
import TypesEditor from "@/components/TypesEditor";
import { Contained, Wide } from "@/components/Width";
import { summaryFromResolution } from "@/lib/contributions/speaker";
import { BASE_LANG, localeHref } from "@/lib/lang";
import { pageLang, pagePlace, readingLang, requireSeenTeamOrText } from "@/lib/lang-server";
import { viewerOf } from "@/lib/grants/store";
import { gameClientFilter, matchesClients, type ClientFamily } from "@/lib/contributions/client";
import { listNpcClients } from "@/lib/npc/clients";
import { filtersOf, nameStateOf, pageOfNpcs } from "@/lib/npc/list";
import { listBodies, listLanguageDirections, listResolutions, resolutionKey, type NpcBodyAnswer } from "@/lib/npc/store";
import { countBodySuggestions, listBodySuggestions } from "@/lib/npc/suggestions";
import { fill } from "@/lib/site-text/format";
import { can, isAdmin, worksIn } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { aiAllowedIn } from "@/lib/teams/kind";
import { gameOf } from "@/lib/teams/store";
import { uiText } from "@/lib/ui-text";
import { loadRoster } from "@/lib/voices/roster-store";

export const metadata: Metadata = { title: "NPCs · Spoken" };

// Other admins answer these too, from here and from the triage queue.
export const dynamic = "force-dynamic";

/**
 * Every NPC and who it is, the bodies players saw that wait for an answer, and the types an NPC
 * can be with the voice each is read by. An answer
 * here holds in every language, so it is the global admin's alone. Every maintainer of the page's
 * language reads the list. Whoever configures the language sets their team's directions in it, and
 * its text maintainers name the NPCs in it.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const session = await currentSession();
  if (!session || !(await aiAllowedIn(lang))) notFound();
  const admin = isAdmin(session.user.role);
  const viewer = await viewerOf(session);
  if (!worksIn(viewer, lang)) notFound();
  const team = await requireSeenTeamOrText(lang, viewer);
  const ownDirections = can(viewer, "configure", lang);
  const renames = can(viewer, "text", lang);

  const search = await searchParams;
  const param = (name: string) => {
    const value = search[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const asked = search.tab;
  const tab = admin && (asked === "types" || asked === "review") ? asked : "npcs";
  const npcs = tab === "npcs";
  const game = await gameOf(lang);
  const [t, roster, resolutions, clients, bodies, languageDirections, suggestions, counted] = await Promise.all([
    readingLang(lang).then(uiText),
    loadRoster(lang),
    // English names are only read to match a search against.
    npcs ? listResolutions(game, lang, { englishNames: lang !== BASE_LANG && Boolean(param("q")) }) : [],
    npcs ? listNpcClients(game) : new Map<string, ClientFamily[]>(),
    npcs ? listBodies(game) : new Map<string, NpcBodyAnswer[]>(),
    npcs && team ? listLanguageDirections(lang) : new Map<string, string>(),
    tab === "review" ? listBodySuggestions(game) : [],
    admin && tab !== "review" ? countBodySuggestions(game) : 0,
  ]);
  const waiting = tab === "review" ? suggestions.length : counted;
  const all = resolutions.map((row) => {
    const summary = summaryFromResolution(row, roster);
    return {
    ...summary,
    clients: clients.get(resolutionKey(row.npcKind, row.npcId)) ?? [],
    bodies: bodies.get(resolutionKey(row.npcKind, row.npcId)) ?? [],
    direction: row.direction ?? null,
    languageDirection: languageDirections.get(resolutionKey(row.npcKind, row.npcId)) ?? null,
    englishName: row.englishName ?? null,
    nameState: nameStateOf(summary, lang),
    };
  });
  // A maintainer who is not the admin comes here for the names their language still lacks.
  const defaultName = renames && !admin ? "other" : "all";
  const read = filtersOf(param, defaultName);
  const filters = { ...read, client: gameClientFilter(game, read.client) };
  const view = pageOfNpcs(all, roster, filters);
  const inBin = all.filter((row) => matchesClients(row.clients, filters.client));
  // Decided over every NPC, not the page shown, so the column does not come and go with paging.
  const anyDirection = all.some((row) => row.direction);
  const anyLanguageDirection = languageDirections.size > 0;

  return (
    <main className="pt-6 pb-24">
      <Contained>
        <h1 className="text-xl font-semibold">{t.menu.npcs}</h1>
        <p className="text-muted-foreground mt-1 mb-5 text-sm">
          {admin ? t.npc.introAdmin : t.npc.intro}
          {ownDirections ? ` ${t.npc.introOwnDirections}` : null}
          {renames && !admin ? ` ${t.npc.introNames}` : null}
        </p>
      </Contained>
      <Wide>
        {admin ? (
          <LinkTabs
            label={t.menu.npcs}
            active={tab}
            tabs={[
              { value: "npcs", label: t.menu.npcs, href: localeHref(place, "/npcs") },
              {
                value: "review",
                label: waiting ? fill(t.npc.review.tabCount, { n: waiting }) : t.npc.review.tab,
                href: localeHref(place, "/npcs?tab=review"),
              },
              { value: "types", label: t.npc.tabTypes, href: localeHref(place, "/npcs?tab=types") },
            ]}
          />
        ) : null}
        {tab === "types" ? (
          <TypesEditor initial={roster.data} />
        ) : tab === "review" ? (
          <BodySuggestions initial={suggestions} roster={roster.data} />
        ) : (
          <NpcEditor
            game={game}
            initial={view.rows}
            total={view.total}
            all={all.length}
            page={view.page}
            pages={view.pages}
            unnamed={inBin.filter((row) => row.nameState === "other").length}
            anyDirection={anyDirection}
            anyLanguageDirection={anyLanguageDirection}
            defaultName={defaultName}
            roster={roster.data}
            readOnly={!admin}
            renames={renames}
            ownDirections={ownDirections}
          />
        )}
      </Wide>
    </main>
  );
}
