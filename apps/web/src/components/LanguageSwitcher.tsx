"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Refreshing } from "@/components/Loading";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { localeHref, stripLang, type Lang } from "@/lib/lang";
import { DEFAULT_GAME, GAME_LABELS, GAMES, type Game } from "@/lib/game";
import type { TeamKind } from "@/lib/permissions";

import { useLang, usePlace } from "./LangProvider";
import { usePendingPush } from "./usePendingPush";

export type OfferedTeam = { slug: string; name: string; core: boolean; kind: TeamKind; game: Game };

/** `teams` only for a language with several teams: those the visitor may see, the core one marked. */
export type Offered = { code: Lang; name: string; enabled: boolean; teams?: OfferedTeam[] };

export type OfferedLanguages = { offered: Offered[]; settled: boolean; retry: () => void };

/**
 * The header's switches (wide and narrow) share one request. Admins can preview disabled languages, so the list
 * belongs to the current session `scope`.
 */
export function useOfferedLanguages(enabled = true, scope = ""): OfferedLanguages {
  const [offered, setOffered] = useState<Offered[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    // A list answered for another session must not be offered to this one, not even for a moment.
    setOffered([]);
    fetch("/api/languages")
      .then((response) => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json();
      })
      .then((body: { languages: Offered[] }) => {
        if (!live) return;
        setOffered(body.languages);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [enabled, scope, attempt]);
  // Cleared as soon as a retry is scheduled, so reopening the menu cannot restart one in flight.
  const retry = useCallback(() => {
    if (!failed) return;
    setFailed(false);
    setAttempt((n) => n + 1);
  }, [failed]);
  // Answered or failed: an empty list that has not been answered yet is not "no languages".
  return { offered, settled: offered.length > 0 || failed, retry };
}

/**
 * Moves the page the reader is on to the same page in another language -- same path, same
 * query -- rather than to the landing page, since a switch that loses the search a reader
 * just ran is a switch nobody uses twice.
 *
 * `chosen` is the language asked for, shown until it arrives: a select controlled by the page's
 * language snapped back to the old one for as long as the new page took to render, which read
 * as a switch that had refused.
 */
export function useLanguageSwitch(): { value: string; pending: boolean; choose: (next: string) => void } {
  const lang = useLang();
  const pathname = usePathname();
  const { pending, push } = usePendingPush();
  const [chosen, setChosen] = useState<string>(lang);
  function choose(next: string) {
    const here = `${stripLang(pathname).path}${window.location.search}`;
    setChosen(next);
    push(localeHref(next as Lang, here));
  }
  return { value: pending ? chosen : lang, pending, choose };
}

/** A choice's value: the language, and the team after a `|` where the language has several. */
function choiceOf(code: string, team?: string | null): string {
  return team ? `${code}|${team}` : code;
}

/**
 * Every pair of language and team, one entry per language where it has a single team. A pick
 * opens the same page at that team's address, the core team's without a
 * prefix. A `page` named the old team's results, so it goes.
 */
function useHeaderSwitch({ offered }: { offered: Offered[] }) {
  const place = usePlace();
  const pathname = usePathname();
  const { pending, push } = usePendingPush();
  const [chosen, setChosen] = useState<string | null>(null);
  const coreOf = (code: string) =>
    offered.find((language) => language.code === code)?.teams?.find((team) => team.core)?.slug;
  const core = coreOf(place.lang);
  const current = choiceOf(place.lang, place.team ?? core);

  function choose(next: string) {
    if (next === current) return;
    const [code, team] = next.split("|") as [Lang, string | undefined];
    const params = new URLSearchParams(window.location.search);
    if (team !== (code === place.lang ? (place.team ?? core) : undefined)) params.delete("page");
    const query = params.toString();
    const here = `${stripLang(pathname).path}${query ? `?${query}` : ""}`;
    setChosen(next);
    push(localeHref({ lang: code, team: team && team !== coreOf(code) ? team : null }, here));
  }

  return { value: pending && chosen ? chosen : current, pending, choose };
}

/**
 * The site header's switch, which decides what every page shows: the language, and the team in
 * a language with several ("Deutsch (Team)"). Asked of the API in the browser so that the
 * layout puts no query in front of every English page. Renders nothing with only one choice.
 */
export default function LanguageSwitcher({ languages }: { languages: Pick<OfferedLanguages, "offered"> }) {
  const { value, pending, choose } = useHeaderSwitch(languages);
  const choices = languages.offered.flatMap((language) => {
    const off = language.enabled ? "" : " (off)";
    // No team to offer (one team, or none the visitor works in): the language's own pages, which are public.
    if (!language.teams?.length) return [{ value: language.code, label: `${language.name}${off}`, game: DEFAULT_GAME }];
    return language.teams.map((team) => ({
      value: choiceOf(language.code, team.slug),
      label: `${language.name} (${team.name})${off}`,
      game: team.game,
    }));
  });

  if (choices.length < 2) return null;
  const groups = GAMES.map((game) => ({ game, choices: choices.filter((choice) => choice.game === game) })).filter(
    (group) => group.choices.length > 0,
  );

  return (
    <div className="flex items-center gap-1.5">
      {pending && <Refreshing />}
      <Select value={value} onValueChange={choose}>
        <SelectTrigger size="sm" className="w-44" aria-label="Language">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="end" className="bn-theme bn-lang-menu">
          {groups.map(({ game, choices: inGame }) => (
            <SelectGroup key={game}>
              {groups.length > 1 && <SelectLabel>{GAME_LABELS[game]}</SelectLabel>}
              {inGame.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
