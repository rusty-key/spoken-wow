"use client";

import { SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Refreshing } from "@/components/Loading";
import TokenText from "@/components/backstage/TokenText";
import { useUiText } from "@/components/UiTextProvider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { EnglishLine } from "@/lib/contributions/english-line";
import { withLang } from "@/lib/lang";

/** The lines a search leaves: every typed word is in the English or in its translation. */
export function matchingEnglishLines(lines: readonly EnglishLine[], typed: string): EnglishLine[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((line) => {
    const text = `${line.english}\n${line.current ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** Loads its lines when opened: some NPCs speak dozens, and most rows never need them. */
export default function EnglishLinePicker({
  contributionId,
  picked,
  disabled,
  onPick,
}: {
  contributionId: number;
  picked: string | null;
  disabled: boolean;
  /** Null clears the pick. True when it was saved. */
  onPick: (lineId: string | null) => Promise<boolean>;
}) {
  const t = useUiText().contributions;
  const place = usePlace();
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<EnglishLine[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [typed, setTyped] = useState("");
  /** Only the latest opening's answer is shown. */
  const asked = useRef(0);

  const load = async () => {
    const ask = ++asked.current;
    setLines(null);
    setFailed(false);
    const response = await fetch(withLang(place, `/api/contributions/english-line?id=${contributionId}`)).catch(() => null);
    const body = response?.ok ? ((await response.json().catch(() => null)) as { lines: EnglishLine[] } | null) : null;
    if (ask !== asked.current) return;
    if (body) setLines(body.lines);
    else setFailed(true);
  };
  const shown = lines && matchingEnglishLines(lines, typed);

  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) void load();
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className="bs-btn" disabled={disabled}>
            {picked === null ? t.pickEnglishLine : t.changeEnglishLine}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="bs bs-drop w-96 max-w-[90vw]">
          <label className="bs-search h-[30px]">
            <SearchIcon className="size-4 shrink-0" aria-hidden />
            <input
              type="search"
              value={typed}
              placeholder={t.searchEnglishLines}
              aria-label={t.searchEnglishLines}
              onChange={(event) => setTyped(event.target.value)}
            />
          </label>
          {failed ? (
            <p>{t.failed}</p>
          ) : shown === null ? (
            <Refreshing />
          ) : shown.length === 0 ? (
            <p>{t.noEnglishLines}</p>
          ) : (
            <ul className="divide-border flex max-h-80 flex-col divide-y overflow-y-auto">
              {shown.map((line) => {
                const textId = `english-line-${contributionId}-${line.lineId}`;
                return (
                  <li key={line.lineId} className="flex items-start gap-3 px-2 py-2.5 text-sm">
                    <div id={textId} className="min-w-0 flex-1">
                      <span className="block whitespace-pre-line">
                        <TokenText text={line.english} />
                      </span>
                      <span className="text-muted-foreground block text-xs whitespace-pre-line">
                        {line.current === null ? t.notTranslatedYet : `${t.currentTranslation}: ${line.current}`}
                      </span>
                    </div>
                    {line.lineId === picked ? (
                      <span className="text-muted-foreground shrink-0 py-1.5">{t.linePicked}</span>
                    ) : (
                      <button
                        type="button"
                        className="bs-btn shrink-0"
                        aria-describedby={textId}
                        disabled={disabled}
                        onClick={() => void onPick(line.lineId).then((saved) => saved && setOpen(false))}
                      >
                        {t.pickThisLine}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </PopoverContent>
      </Popover>
      {picked !== null ? (
        <button type="button" className="bs-btn bs-btn-text" disabled={disabled} onClick={() => void onPick(null)}>
          {t.clearPick}
        </button>
      ) : null}
    </div>
  );
}
