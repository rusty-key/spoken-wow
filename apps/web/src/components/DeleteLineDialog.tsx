"use client";

import { useState, type ReactNode } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSession } from "@/lib/auth-client";
import { languageInfo, withLang } from "@/lib/lang";
import { isAdmin } from "@/lib/permissions";
import type { LineSource } from "@/lib/sections";
import { fill } from "@/lib/site-text/format";

export type DeleteTarget = {
  source: LineSource;
  lineId: string;
  subject: string;
  text: string | null;
};

/**
 * The Delete action and its dialog for an explorer: `open` is null for anyone but an admin, and
 * `dialog` goes anywhere in the page.
 */
export function useDeleteLine(onDeleted: (target: DeleteTarget) => void): {
  open: ((target: DeleteTarget) => void) | null;
  dialog: ReactNode;
} {
  const { data: session } = useSession();
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  return {
    open: isAdmin(session?.user.role) ? setTarget : null,
    dialog: target && (
      <DeleteLineDialog
        target={target}
        onDeleted={() => {
          setTarget(null);
          onDeleted(target);
        }}
        onCancel={() => setTarget(null)}
      />
    ),
  };
}

function DeleteLineDialog({
  target,
  onDeleted,
  onCancel,
}: {
  target: DeleteTarget;
  onDeleted: () => void;
  onCancel: () => void;
}) {
  const words = useUiText().catalogue.dialogs;
  const t = words.deleteLine;
  const lang = useLang();
  const place = usePlace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams({ source: target.source, lineId: target.lineId });
      const response = await fetch(withLang(place, `/api/lines?${params}`), { method: "DELETE" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? `request failed (${response.status})`);
        return;
      }
      onDeleted();
    } catch (problem) {
      setError(String(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{fill(t.body, { lang: languageInfo(lang)?.name ?? lang })}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <span className="text-muted-foreground text-xs">
            {target.subject} · {target.lineId}
          </span>
          {target.text && (
            <p className="text-muted-foreground bg-muted/40 max-h-24 overflow-y-auto rounded-md px-3 py-2 text-xs whitespace-pre-wrap">
              {target.text}
            </p>
          )}
        </div>

        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            {words.cancel}
          </Button>
          <Button variant="destructive" disabled={busy} onClick={() => void remove()}>
            {busy ? t.deleting : t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
