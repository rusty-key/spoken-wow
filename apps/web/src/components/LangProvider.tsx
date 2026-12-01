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
const PlaceContext = createContext<Place>({ lang: BASE_LANG, team: null });

/**
 * The page's team is read off the address, not the layout: `/quests` and `/team/enUS/quests`
 * share the `[lang]` layout, which a client navigation between them does not render again. Once
 * here, so a navigation that keeps the team re-renders no component that reads it.
 */
export function LangProvider({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const named = teamPath(usePathname() ?? "");
  const team = named?.lang === lang ? named.team : null;
  const place = useMemo(() => ({ lang, team }), [lang, team]);
  return (
    <LangContext.Provider value={lang}>
      <PlaceContext.Provider value={place}>{children}</PlaceContext.Provider>
    </LangContext.Provider>
  );
}

export function useLang(): Lang {
  return useContext(LangContext);
}

/** The page's language with its team, which every link within the page keeps. */
export function usePlace(): Place {
  return useContext(PlaceContext);
}
