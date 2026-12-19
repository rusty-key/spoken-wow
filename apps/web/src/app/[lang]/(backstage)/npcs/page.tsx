import type { Metadata } from "next";
import { notFound } from "next/navigation";

import NpcEditor from "@/components/NpcEditor";
import { LinkTabs } from "@/components/StatusTabs";
import TypesEditor from "@/components/TypesEditor";
import { Contained, Wide } from "@/components/Width";
import type { ClientFamily } from "@/lib/contributions/client";
import { summaryFromResolution } from "@/lib/contributions/speaker";
import { BASE_LANG, localeHref } from "@/lib/lang";
import { pageLang, pagePlace, readingLang } from "@/lib/lang-server";
import { viewerOf } from "@/lib/grants/store";
import { listNpcClients } from "@/lib/npc/clients";
import { listBodies, listLanguageDirections, listResolutions, resolutionKey, type NpcBodyAnswer } from "@/lib/npc/store";
import { can, isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { aiAllowedIn } from "@/lib/teams/kind";
import { uiText } from "@/lib/ui-text";
import { loadRoster } from "@/lib/voices/roster-store";

export const metadata: Metadata = { title: "NPCs · Spoken" };

// Other admins answer these too, from here and from the triage queue.
export const dynamic = "force-dynamic";

/**
 * Every NPC and who it is, and the types an NPC can be with the voice each is read by. An answer
 * here holds in every language, so it is the global admin's alone. Whoever configures the page's
 * language reads the NPCs and sets their directions in that language.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const session = await currentSession();
  if (!session || !(await aiAllowedIn(lang))) notFound();
  const admin = isAdmin(session.user.role);
  // English's own direction is the global one, which only the admin sets.
  const ownDirections = lang !== BASE_LANG && can(await viewerOf(session), "configure", lang);
  if (!admin && !ownDirections) notFound();

  const tab = admin && (await searchParams).tab === "types" ? "types" : "npcs";
  const npcs = tab === "npcs";
  const [t, roster, resolutions, clients, bodies, languageDirections] = await Promise.all([
    readingLang(lang).then(uiText),
    loadRoster(lang),
    npcs ? listResolutions() : [],
    npcs ? listNpcClients() : new Map<string, ClientFamily[]>(),
    npcs ? listBodies() : new Map<string, NpcBodyAnswer[]>(),
    npcs && ownDirections ? listLanguageDirections(lang) : new Map<string, string>(),
  ]);

  return (
    <main className="pt-6 pb-24">
      <Contained>
        <h1 className="text-xl font-semibold">{t.menu.npcs}</h1>
        <p className="text-muted-foreground mt-1 mb-5 text-sm">
          {admin ? t.npc.introAdmin : t.npc.intro}
          {ownDirections ? ` ${t.npc.introOwnDirections}` : null}
        </p>
      </Contained>
      <Wide>
        {admin ? (
          <LinkTabs
            label={t.menu.npcs}
            active={tab}
            tabs={[
              { value: "npcs", label: t.menu.npcs, href: localeHref(place, "/npcs") },
              { value: "types", label: t.npc.tabTypes, href: localeHref(place, "/npcs?tab=types") },
            ]}
          />
        ) : null}
        {tab === "types" ? (
          <TypesEditor initial={roster.data} />
        ) : (
          <NpcEditor
            initial={resolutions.map((row) => ({
              ...summaryFromResolution(row, roster),
              clients: clients.get(resolutionKey(row.npcKind, row.npcId)) ?? [],
              bodies: bodies.get(resolutionKey(row.npcKind, row.npcId)) ?? [],
              direction: row.direction ?? null,
              languageDirection: languageDirections.get(resolutionKey(row.npcKind, row.npcId)) ?? null,
            }))}
            roster={roster.data}
            readOnly={!admin}
            ownDirections={ownDirections}
          />
        )}
      </Wide>
    </main>
  );
}
