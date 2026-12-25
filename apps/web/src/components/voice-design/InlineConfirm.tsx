"use client";

import { Loader2, Trash2, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { cn } from "@/lib/utils";

/**
 * A question asked in place of the button that raised it. Focus moves to the answer and back to the
 * button afterwards: the swap would otherwise drop a keyboard user's focus to the top of the page.
 */
export default function InlineConfirm({
  question,
  label,
  open,
  working = false,
  disabled = false,
  danger = true,
  onCancel,
  onConfirm,
  trigger,
  Icon = Trash2,
  extra,
}: {
  question: string;
  label: string;
  open: boolean;
  working?: boolean;
  disabled?: boolean;
  /** Red for what cannot be taken back; gold for a step that spends credits. */
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  trigger: ReactNode;
  Icon?: LucideIcon;
  extra?: ReactNode;
}) {
  const t = useUiText().voiceDesign;
  const questionId = useId();
  const confirm = useRef<HTMLButtonElement>(null);
  const wrapper = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) confirm.current?.focus();
    else if (wasOpen.current && wrapper.current?.contains(document.activeElement) === false) {
      wrapper.current.querySelector<HTMLElement>("button, [tabindex]")?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  return (
    <span ref={wrapper} className="vd-confirm-slot">
      {open ? (
        <span
          className="vd-confirm"
          role="group"
          aria-labelledby={questionId}
          onKeyDown={(event) => {
            if (event.key === "Escape") onCancel();
          }}
        >
          <span id={questionId}>{question}</span>
          {extra}
          <button ref={confirm} type="button" className={cn("bs-btn", danger ? "bs-btn-danger" : "bs-btn-primary")} disabled={disabled} onClick={onConfirm}>
            {working ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Icon size={14} aria-hidden="true" />}
            {label}
          </button>
          <button type="button" className="bs-btn bs-btn-text" onClick={onCancel}>
            {t.cancel}
          </button>
        </span>
      ) : (
        trigger
      )}
    </span>
  );
}
