"use client";

import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUiText } from "@/components/UiTextProvider";
import { GAME_LABELS, GAMES } from "@/lib/game";
import type { GrantRow } from "@/lib/grants/store";
import { allLangs, isLang, langName, type Lang } from "@/lib/lang";
import { CAPABILITIES, canGrant, type Capability, type Viewer } from "@/lib/permissions";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

/** Only a site admin opens the users page. */
const SITE_ADMIN: Viewer = { role: "admin", grants: [] };

/**
 * A tint per capability, so who can do what reads down the column without reading the
 * words. The heavier the capability, the warmer: admin is the only red one.
 */
export const CAPABILITY_COLOURS: Record<Capability, string> = {
  text: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  edit: "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  regenerate: "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  record: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  stories: "border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
  ignore: "border-zinc-500/40 bg-zinc-500/10 text-zinc-700 dark:text-zinc-300",
  configure: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  admin: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

/** `text` is one game's; every other capability is a team's, its game null. */
export type GrantChoice = Pick<GrantRow, "capability" | "game">;

const CHOICES: readonly GrantChoice[] = CAPABILITIES.flatMap((capability): GrantChoice[] =>
  capability === "text" ? GAMES.map((game) => ({ capability, game })) : [{ capability, game: null }],
);

const keyOf = ({ capability, game }: GrantChoice) => (game ? `${capability}:${game}` : capability);

function useChoiceLabel() {
  const { capabilities } = useUiText().dashboard;
  return ({ capability, game }: GrantChoice) =>
    game ? `${capabilities[capability]} (${GAME_LABELS[game]})` : capabilities[capability];
}

/**
 * One person's languages for the site admin's user list: what they hold in each, every
 * capability removable, and a way to add another.
 */
export default function GrantCell({
  grants,
  busy,
  onGrant,
  onRevoke,
}: {
  grants: readonly GrantRow[];
  busy: boolean;
  onGrant: (lang: Lang, choices: GrantChoice[]) => Promise<boolean>;
  onRevoke: (lang: Lang, choice: GrantChoice) => void;
}) {
  const words = useUiText().teams;
  const label = useChoiceLabel();
  // Which popover is open: "new" for any language, or the language whose "+" was clicked.
  const [open, setOpen] = useState<"new" | Lang | null>(null);
  const byLang = new Map<Lang, GrantChoice[]>();
  for (const grant of grants) {
    if (!isLang(grant.lang)) continue;
    const held = byLang.get(grant.lang);
    if (held) held.push(grant);
    else byLang.set(grant.lang, [grant]);
  }
  const offer = (lang: Lang) => {
    const held = new Set(byLang.get(lang)?.map(keyOf));
    return CHOICES.filter((choice) => !held.has(keyOf(choice)) && canGrant(SITE_ADMIN, choice.capability, lang, true));
  };

  return (
    <div className="flex flex-col items-start gap-1">
      {[...byLang].map(([lang, choices]) => (
        <div key={lang} className="flex flex-wrap items-center gap-1">
          <span className="text-muted-foreground min-w-24 text-xs">{langName(lang)}</span>
          {choices.map((choice) => (
            <Badge key={keyOf(choice)} variant="outline" className={cn(CAPABILITY_COLOURS[choice.capability], "pr-0.5")}>
              {label(choice)}
              <button
                type="button"
                disabled={busy}
                aria-label={fill(words.removeIn, { capability: label(choice), name: langName(lang) })}
                className="rounded-full px-1 opacity-60 hover:opacity-100 disabled:opacity-30"
                onClick={() => onRevoke(lang, choice)}
              >
                ×
              </button>
            </Badge>
          ))}
          {offer(lang).length > 0 ? (
            <GrantPopover
              open={open === lang}
              onOpenChange={(next) => setOpen(next ? lang : null)}
              trigger={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={busy}
                  aria-label={fill(words.grantMoreIn, { name: langName(lang) })}
                >
                  +
                </Button>
              }
            >
              <GrantPicker
                offer={offer}
                lang={lang}
                busy={busy}
                onPick={(lang, choices) =>
                  void onGrant(lang, choices).then((ok) => {
                    if (ok) setOpen(null);
                  })
                }
              />
            </GrantPopover>
          ) : null}
        </div>
      ))}
      {allLangs().some((lang) => offer(lang).length > 0) ? (
        <GrantPopover
          open={open === "new"}
          onOpenChange={(next) => setOpen(next ? "new" : null)}
          trigger={
            // Pulled left by its own padding, so its text lines up with the language names.
            <Button variant="ghost" size="xs" disabled={busy} className="-ml-2">
              + {words.grant}
            </Button>
          }
        >
          <GrantPicker
            offer={offer}
            busy={busy}
            onPick={(lang, choices) =>
              void onGrant(lang, choices).then((ok) => {
                if (ok) setOpen(null);
              })
            }
          />
        </GrantPopover>
      ) : null}
    </div>
  );
}

function GrantPopover({
  open,
  onOpenChange,
  trigger,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      {/* Mounted only while open, so the choice starts fresh each time. */}
      <PopoverContent align="start" className="w-auto max-w-[min(32rem,calc(100vw-2rem))]">
        {children}
      </PopoverContent>
    </Popover>
  );
}

/**
 * A language, the capabilities to give in it, and a button: what every grant is made from.
 * Several at once, since somebody brought into a language usually needs more than one.
 *
 * `offer` says what may be granted in each language; languages it offers nothing in are
 * left out, and changing the language clears what was ticked. `lang` fixes the language and
 * hides its select, for adding to one somebody already holds.
 */
function GrantPicker({
  offer,
  lang: fixed,
  busy,
  onPick,
}: {
  offer: (lang: Lang) => readonly GrantChoice[];
  lang?: Lang;
  busy: boolean;
  onPick: (lang: Lang, choices: GrantChoice[]) => void;
}) {
  const words = useUiText().teams;
  const label = useChoiceLabel();
  const langs = allLangs().filter((code) => offer(code).length > 0);
  const [lang, setLang] = useState(fixed ?? langs[0]);
  const [picked, setPicked] = useState<ReadonlySet<GrantChoice>>(new Set());
  const offered = lang ? offer(lang) : [];

  const toggle = (choice: GrantChoice) =>
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(choice)) next.add(choice);
      return next;
    });

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        // In CHOICES' order, whatever order they were ticked in.
        if (lang && picked.size) onPick(lang, offered.filter((choice) => picked.has(choice)));
      }}
    >
      {fixed ? null : (
        <Select
          value={lang}
          onValueChange={(value) => {
            setLang(value as Lang);
            setPicked(new Set());
          }}
        >
          <SelectTrigger className="w-40" aria-label={words.language}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {langs.map((code) => (
              <SelectItem key={code} value={code}>
                {langName(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <div role="group" aria-label={words.capabilities} className="flex flex-wrap gap-1">
        {offered.map((choice) => (
          <Button
            key={keyOf(choice)}
            type="button"
            size="sm"
            variant="outline"
            aria-pressed={picked.has(choice)}
            className={cn(picked.has(choice) ? CAPABILITY_COLOURS[choice.capability] : "text-muted-foreground")}
            onClick={() => toggle(choice)}
          >
            {label(choice)}
          </Button>
        ))}
      </div>
      <Button type="submit" size="sm" disabled={busy || !lang || picked.size === 0}>
        {fixed ? fill(words.grantIn, { name: langName(fixed) }) : words.grant}
      </Button>
    </form>
  );
}
