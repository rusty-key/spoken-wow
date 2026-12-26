"use client";

import { MoreHorizontalIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { AudioState } from "@/lib/audio-state";
import { SKIP_WORDS } from "@/lib/generation/client";
import { fill } from "@/lib/site-text/format";
import type { UnvoicedReason } from "@/lib/text-gate";
import { cn } from "@/lib/utils";

export type RowAction = {
  label: string;
  /** The accessible name, which names the line, so a screen reader hears whose line it acts on. */
  aria: string;
  title?: string;
  onClick: () => void;
  /** Gold when the line already carries what this action set: a rewrite, an ignore. */
  marked?: boolean;
  /** Why the action cannot run now, shown in place of running it. */
  disabled?: string;
  /** The one thing this row needs: drawn as the gold button. */
  emphasis?: boolean;
};

/**
 * A row's actions in words: the common ones as buttons, the rare ones behind "More".
 *
 * Somebody who may only report gets that one action as a plain button, since a menu holding a
 * single item is one more click for nothing.
 */
export function RowActions({
  subject,
  primary,
  more,
  badge,
}: {
  /** The line, as the action names say it, so the More button is not the same name on every row. */
  subject: string;
  primary: RowAction[];
  more: RowAction[];
  /** The open-reports chip, which stays in sight. */
  badge?: ReactNode;
}) {
  const t = useUiText().catalogue.row.actions;
  const [open, setOpen] = useState(false);
  // A picked item runs once the popover has closed, with focus put back on More by hand: the
  // popover hands focus to the page, and a dialog opened before that loses it and returns focus
  // to the page top when it closes. Other closes keep the popover's own handling, which leaves
  // focus where a click outside put it.
  const picked = useRef<RowAction | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const inMenu = primary.length > 0 || more.length > 1 ? more : [];
  const inline = inMenu.length > 0 ? primary : [...primary, ...more];

  return (
    <span className="cat-actions">
      {badge}
      {inline.map((action) => (
        <button
          key={action.aria}
          type="button"
          className={cn("bs-btn cat-act", action.emphasis ? "bs-btn-primary" : "bs-btn-text", action.marked && "cat-marked")}
          aria-label={action.aria}
          title={action.disabled ?? action.title}
          disabled={action.disabled !== undefined}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ))}
      {inMenu.length > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button ref={trigger} type="button" className="bs-btn bs-btn-text cat-act cat-more" aria-label={fill(t.moreFor, { subject })} title={t.more}>
              <MoreHorizontalIcon aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="cat-menu w-auto min-w-48 p-1"
            aria-label={fill(t.moreFor, { subject })}
            onCloseAutoFocus={(event) => {
              const action = picked.current;
              if (!action) return;
              picked.current = null;
              event.preventDefault();
              trigger.current?.focus();
              setTimeout(action.onClick, 0);
            }}
          >
            {inMenu.map((action) => (
              <button
                key={action.aria}
                type="button"
                className={cn("cat-menu-item", action.marked && "cat-marked")}
                aria-label={action.aria}
                title={action.disabled ?? action.title}
                disabled={action.disabled !== undefined}
                onClick={() => {
                  picked.current = action;
                  setOpen(false);
                }}
              >
                {action.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
    </span>
  );
}

/**
 * Regenerating everything the search matches. Gold and worded as the task when the list is
 * narrowed to missing or outdated audio, since then generating them is why the list is open;
 * a quiet button otherwise, where it would remake audio that is fine.
 */
export function BatchGenerate({
  total,
  state,
  noun,
  onClick,
}: {
  total: number;
  state: AudioState | undefined;
  /** Which word the count is of: lines, or pages. */
  noun: "line" | "page";
  onClick: () => void;
}) {
  const t = useUiText().catalogue.row.batch;
  if (state === "untranslated") return null;
  const count = total.toLocaleString();
  const what =
    noun === "page" ? (total === 1 ? t.pageOne : t.pageMany) : total === 1 ? t.one : t.many;
  if (state === "missing" || state === "stale") {
    return (
      <button type="button" className="bs-btn bs-btn-primary ml-auto" onClick={onClick}>
        {fill(state === "missing" ? t.generate : t.regenerateOutdated, { count, what })}
      </button>
    );
  }
  return (
    <button type="button" className="bs-btn ml-auto" onClick={onClick}>
      {fill(t.regenerateAll, { count, what })}
    </button>
  );
}

export type StateTone = "missing" | "stale" | "current" | "skip" | "error";

/** A line's audio state as a coloured dot and a word. */
export function StateWord({ tone, title, children }: { tone: StateTone; title?: string; children: ReactNode }) {
  return (
    <span className={cn("cat-state", `cat-state-${tone}`)} title={title}>
      <i aria-hidden="true" />
      {children}
    </span>
  );
}

/** StateWord for a row whose audio is not current. `unvoiced` is why no audio can be made for it. */
export function AudioStateWord({
  state,
  unvoiced = null,
}: {
  state: Exclude<AudioState, "current">;
  unvoiced?: UnvoicedReason | null;
}) {
  const { row, facets, dialogs } = useUiText().catalogue;
  if (state === "untranslated") return <StateWord tone="skip">{facets.audioLower.untranslated}</StateWord>;
  if (state === "missing" && unvoiced) {
    return (
      <StateWord tone="skip" title={row.noAudio}>
        {dialogs.regenerate.reasons[SKIP_WORDS[unvoiced]]}
      </StateWord>
    );
  }
  return <StateWord tone={state}>{state === "missing" ? row.noAudio : row.outdated}</StateWord>;
}
