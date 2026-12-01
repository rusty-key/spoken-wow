"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useMemo } from "react";

import { BASE_LANG, type Lang, type Place } from "@/lib/lang";
import { teamPath } from "@/lib/teams/place";

/**
 * The page's language, for client components.
 *
 * From the layout rather than read off usePathname, which reports the address the browser
 * shows: an English page is served at /quests with no prefix at all, and would be
 * indistinguishable from a path that simply has no language.
 */
const LangContext = createContext<Lang>(BASE_LANG);

export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  return <LangContext.Provider value={lang}>{children}</LangContext.Provider>;
}

export function useLang(): Lang {
  return useContext(LangContext);
}

/**
 * The page's language with its team, which every link within the page keeps (localeHref). The
 * team is read off the address, not the layout: `/quests` and `/team/enUS/quests` share the
 * `[lang]` layout, which a client navigation between them does not render again.
 */
export function usePlace(): Place {
  const lang = useLang();
  const named = teamPath(usePathname() ?? "");
  const team = named?.lang === lang ? named.team : null;
  // One object while the page stays put, so it can sit in a hook's dependencies.
  return useMemo(() => ({ lang, team }), [lang, team]);
}
