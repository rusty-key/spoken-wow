"use client";

import { createContext, useContext } from "react";

import { BASE_LANG, type Lang, type Place } from "@/lib/lang";

/**
 * The page's language and team, for client components.
 *
 * From the layout rather than read off usePathname, which reports the address the browser
 * shows: an English page is served at /quests with no prefix at all, and would be
 * indistinguishable from a path that simply has no language.
 */
const PlaceContext = createContext<Place>({ lang: BASE_LANG, team: null });

export function LangProvider({ lang, team = null, children }: { lang: Lang; team?: string | null; children: React.ReactNode }) {
  return <PlaceContext.Provider value={{ lang, team }}>{children}</PlaceContext.Provider>;
}

export function useLang(): Lang {
  return useContext(PlaceContext).lang;
}

/** The page's language with its team, which every link within the page keeps (localeHref). */
export function usePlace(): Place {
  return useContext(PlaceContext);
}
