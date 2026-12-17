"use client";

import { useState, type ReactNode } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * Why a line is dropped: one click for a common reason, or the reviewer's own words. Opens beside
 * the button that asks for it. The caller holds it open until the drop lands, so a refusal keeps
 * the reviewer's words.
 */
export default function DropReasons({
  reasons,
  open,
  disabled,
  onOpenChange,
  onPick,
  children,
}: {
  reasons: readonly string[];
  open: boolean;
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (reason: string) => void;
  /** The button that opens it. */
  children: ReactNode;
}) {
  const t = useUiText().catalogue.drop;
  const [own, setOwn] = useState("");
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        className="bs bs-drop w-72"
        // Portalled, but React still bubbles the click to the row, whose handler may fold it.
        onClick={(event) => event.stopPropagation()}
      >
        <p>{t.why}</p>
        {reasons.map((reason) => (
          <button key={reason} type="button" className="bs-reason" disabled={disabled} onClick={() => onPick(reason)}>
            {reason}
          </button>
        ))}
        <form
          className="mt-1 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (own.trim()) onPick(own.trim());
          }}
        >
          <label className="bs-search h-[30px] flex-1">
            <span className="sr-only">{t.anotherReason}</span>
            <input value={own} maxLength={200} placeholder={t.placeholder} onChange={(event) => setOwn(event.target.value)} />
          </label>
          <button type="submit" className="bs-btn bs-btn-danger" disabled={disabled || !own.trim()}>
            {t.drop}
          </button>
        </form>
      </PopoverContent>
    </Popover>
  );
}
