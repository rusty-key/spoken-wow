"use client";

import { useCallback, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { useToast } from "@/components/ui/toast";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";

type Removal = {
  /** Names what is going, for `removing`. */
  key: string;
  /** The DELETE route, which answers with the `undoId` that undoes it. */
  url: string;
  /** What the delete acted on, as its toasts name it. */
  subject: string;
  done: { title: string; detail?: string };
  failed: string;
  /** Fetches the touched rows again. They stay marked until it is done. */
  refresh: () => Promise<void>;
};

async function send(url: string, init: RequestInit): Promise<{ body: { error?: string; undoId?: string | null }; ok: boolean; status?: number }> {
  const response = await fetch(url, init).catch(() => null);
  return { ok: response?.ok ?? false, status: response?.status, body: (await response?.json().catch(() => null)) ?? {} };
}

/**
 * Deletes an explorer makes: which are under way, and a toast for each that ends, with its Undo.
 * `onUndone` fetches the page again, as a row that is gone has no place left to be refreshed in.
 */
export function useRemovals(onUndone: () => void): {
  removing: ReadonlySet<string>;
  remove: (removal: Removal) => Promise<void>;
} {
  const place = usePlace();
  const toast = useToast();
  const t = useUiText().catalogue.dialogs.deleteLine;
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());

  const undo = useCallback(
    async (undoId: string, subject: string) => {
      const { ok, status, body } = await send(withLang(place, "/api/lines/undo"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: undoId }),
      });
      if (!ok) {
        // The toast clicked is gone, and it was the only way to this undo. 404: already undone.
        const retry = status === 404 ? undefined : () => void undo(undoId, subject);
        const detail = [subject, body.error].filter(Boolean).join(" · ");
        return toast({ tone: "error", title: t.undoFailed, detail, sticky: retry !== undefined, undo: retry });
      }
      toast({ tone: "info", title: fill(t.undone, { subject }) });
      onUndone();
    },
    [onUndone, place, t, toast],
  );

  const remove = useCallback(
    async ({ key, url, subject, done, failed, refresh }: Removal) => {
      setRemoving((current) => new Set(current).add(key));
      try {
        const { ok, body } = await send(withLang(place, url), { method: "DELETE" });
        if (!ok) return toast({ tone: "error", title: failed, detail: body.error });
        await refresh();
        const { undoId } = body;
        // Sticky: a delete made by accident is often noticed only once the rows are gone.
        toast({ tone: "info", ...done, sticky: true, undo: undoId ? () => void undo(undoId, subject) : undefined });
      } finally {
        setRemoving((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    [place, toast, undo],
  );

  return { removing, remove };
}
