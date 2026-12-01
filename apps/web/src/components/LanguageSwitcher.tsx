"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { Refreshing } from "@/components/Loading";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { localeHref, stripLang, type Lang } from "@/lib/lang";

import { useLang } from "./LangProvider";
import { usePendingPush } from "./usePendingPush";

export type OfferedTeam = { slug: string; name: string };

/** `teams` and `team`, the one picked, only for a language with several teams. */
export type Offered = { code: Lang; name: string; enabled: boolean; teams?: OfferedTeam[]; team?: string };

export type OfferedLanguages = {
  offered: Offered[];
  settled: boolean;
  retry: () => void;
  /** Marks `team` as the one picked in `lang`, as the server now has it. */
  picked: (lang: Lang, team: string) => void;
};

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
  const picked = useCallback((lang: Lang, team: string) => {
    setOffered((list) => list.map((language) => (language.code === lang ? { ...language, team } : language)));
  }, []);
  // Answered or failed: an empty list that has not been answered yet is not "no languages".
  return { offered, settled: offered.length > 0 || failed, retry, picked };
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
function choiceOf(code: string, team?: string): string {
  return team ? `${code}|${team}` : code;
}

/**
 * Every pair of language and team, one entry per language where it has a single team. The
 * pick is saved (POST /api/teams/acting) before the page moves, since the server reads it: a
 * site owner then works inside that team, anybody else listens to it. A `team` or `page` in
 * the address named the old team's view and its results, so both go.
 */
function useHeaderSwitch({ offered, picked }: Pick<OfferedLanguages, "offered" | "picked">) {
  const lang = useLang();
  const pathname = usePathname();
  const router = useRouter();
  const { pending, push } = usePendingPush();
  const [chosen, setChosen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const current = choiceOf(lang, offered.find((language) => language.code === lang)?.team);

  async function choose(next: string) {
    const [code, team] = next.split("|") as [Lang, string | undefined];
    const was = offered.find((language) => language.code === code)?.team;
    const params = new URLSearchParams(window.location.search);
    if (team && team !== was) {
      setChosen(next);
      setSaving(true);
      const response = await fetch("/api/teams/acting", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lang: code, team }),
      }).catch(() => null);
      setSaving(false);
      if (!response?.ok) {
        setChosen(null);
        return;
      }
      picked(code, team);
      params.delete("team");
      params.delete("page");
    }
    const query = params.toString();
    const here = `${stripLang(pathname).path}${query ? `?${query}` : ""}`;
    setChosen(next);
    push(localeHref(code, here));
    // The address may be the one already open, which a push alone would not render again.
    if (code === lang) router.refresh();
  }

  const busy = pending || saving;
  return { value: busy && chosen ? chosen : current, pending: busy, choose };
}

/**
 * The site header's switch, which decides what every page shows: the language, and the team in
 * a language with several ("Deutsch (Team)"). Asked of the API in the browser so that the
 * layout puts no query in front of every English page. Renders nothing with only one choice.
 */
export default function LanguageSwitcher({ languages }: { languages: Pick<OfferedLanguages, "offered" | "picked"> }) {
  const { value, pending, choose } = useHeaderSwitch(languages);
  const choices = languages.offered.flatMap((language) => {
    const off = language.enabled ? "" : " (off)";
    if (!language.teams) return [{ value: language.code, label: `${language.name}${off}` }];
    return language.teams.map((team) => ({
      value: choiceOf(language.code, team.slug),
      label: `${language.name} (${team.name})${off}`,
    }));
  });

  if (choices.length < 2) return null;

  return (
    <div className="flex items-center gap-1.5">
      {pending && <Refreshing />}
      <Select value={value} onValueChange={(next) => void choose(next)}>
        <SelectTrigger size="sm" className="w-44" aria-label="Language">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper" align="end" className="bn-theme bn-lang-menu">
          {choices.map((choice) => (
            <SelectItem key={choice.value} value={choice.value}>
              {choice.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
