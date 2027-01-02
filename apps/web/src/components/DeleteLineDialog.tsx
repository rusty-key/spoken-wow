"use client";

import { useEffect, useState, type ReactNode } from "react";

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
import type { useRemovals } from "@/components/useRemovals";
import { useSession } from "@/lib/auth-client";
import { languageInfo, withLang } from "@/lib/lang";
import { isAdmin } from "@/lib/permissions";
import type { SearchResult } from "@/lib/search";
import type { LineSource } from "@/lib/sections";
import { fill } from "@/lib/site-text/format";

export type DeleteTarget = {
  source: LineSource;
  lineId: string;
  subject: string;
  text: string | null;
  /** The search hides an ignored line's speakers unless asked for them. */
  ignored?: boolean;
};

/**
 * The Delete action and its dialog for an explorer: `open` is null for anyone but an admin, and
 * `dialog` goes anywhere in the page. The dialog closes on Delete, and `remove` marks the rows of
 * `keyOf(target)` until `refresh` has fetched them again.
 */
export function useDeleteLine(
  remove: ReturnType<typeof useRemovals>["remove"],
  refresh: (target: DeleteTarget) => Promise<void>,
  keyOf: (target: DeleteTarget) => string = (target) => target.lineId,
): {
  open: ((target: DeleteTarget) => void) | null;
  dialog: ReactNode;
} {
  const { data: session } = useSession();
  const t = useUiText().catalogue.dialogs.deleteLine;
  const [target, setTarget] = useState<DeleteTarget | null>(null);
  return {
    open: isAdmin(session?.user.role) ? setTarget : null,
    dialog: target && (
      <DeleteLineDialog
        target={target}
        onConfirm={() => {
          setTarget(null);
          void remove({
            key: keyOf(target),
            url: `/api/lines?${new URLSearchParams({ source: target.source, lineId: target.lineId })}`,
            subject: target.subject,
            done: { title: t.deleted, detail: `${target.subject} · ${target.lineId}` },
            failed: t.failed,
            refresh: () => refresh(target),
          });
        }}
        onCancel={() => setTarget(null)}
      />
    ),
  };
}

/** More than any line has: the search answers a page at a time, and the warning counts them all. */
const EVERY_SPEAKER = "10000";
const NAMES_SHOWN = 5;

/** Who speaks a quest line, each once: null while asking, "unknown" when that failed. */
function useLineSpeakers(target: DeleteTarget): string[] | "unknown" | null {
  const place = usePlace();
  const quests = target.source === "quests";
  const [speakers, setSpeakers] = useState<string[] | "unknown" | null>(quests ? null : []);

  useEffect(() => {
    if (!quests) return;
    const controller = new AbortController();
    // Every voice's row: deleting one voice's line deletes the text they all read.
    const search = new URLSearchParams({ line: target.lineId, voices: "1", limit: EVERY_SPEAKER });
    if (target.ignored) search.set("ignored", "1");
    fetch(withLang(place, `/api/quests/search?${search}`), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`request failed (${response.status})`);
        const { lines } = (await response.json()) as SearchResult;
        setSpeakers([...new Map(lines.map((line) => [`${line.npcType}:${line.npcId}`, line.npcName])).values()]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSpeakers("unknown");
      });
    return () => controller.abort();
  }, [place, quests, target]);

  return speakers;
}

function DeleteLineDialog({
  target,
  onConfirm,
  onCancel,
}: {
  target: DeleteTarget;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { dialogs: words, row } = useUiText().catalogue;
  const t = words.deleteLine;
  const lang = useLang();
  const speakers = useLineSpeakers(target);
  const warning =
    speakers === "unknown"
      ? t.unchecked
      : speakers && speakers.length > 1
        ? fill(t.speakers, { n: speakers.length, names: speakers.slice(0, NAMES_SHOWN).join(", ") + (speakers.length > NAMES_SHOWN ? ", …" : ""), action: row.removeSpeaker })
        : null;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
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

        {speakers === null && <p className="text-muted-foreground text-xs">{t.checking}</p>}
        {warning && (
          <p role="alert" className="rounded-md border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm text-amber-300">
            {warning}
          </p>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {words.cancel}
          </Button>
          {/* Held until the speakers are known, or a quick click would miss the warning. */}
          <Button variant="destructive" disabled={speakers === null} onClick={onConfirm}>
            {t.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
