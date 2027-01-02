"use client";

import { useEffect, useState } from "react";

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
import { langName } from "@/lib/lang";
import { branchesOnPlayerGender } from "@/lib/player-words";
import type { QuestTextVersion } from "@/lib/quests/text";
import { readQuestText, restoreQuestText, saveQuestText } from "@/lib/quests/text-client";
import type { ResultLine } from "@/lib/search";
import { fill } from "@/lib/site-text/format";

type Props = {
  line: Pick<ResultLine, "lineId" | "variant" | "npcName" | "playerGender" | "override">;
  /** The ids of the lines written: not this one's where a `$G` branch split it. */
  onSaved: (lineIds: string[]) => void;
  onCancel: () => void;
};

/**
 * Rewriting a quest line's original text, which every team in the language voices. Mount it per
 * line, so a draft never carries over to the next one.
 */
export default function QuestTextDialog({ line, onSaved, onCancel }: Props) {
  const catalogue = useUiText().catalogue;
  const words = catalogue.dialogs;
  const t = words.original;
  const lang = useLang();
  const place = usePlace();
  const [versions, setVersions] = useState<QuestTextVersion[] | null>(null);
  const [draft, setDraft] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { lineId, variant = 0 } = line;
  const live = versions?.find((version) => version.isCurrent);

  // The draft starts from the live version, not the row: the row may be older, and saving it
  // under the live version's number would undo somebody's edit without a conflict.
  useEffect(() => {
    let open = true;
    void readQuestText(place, { lineId, variant }).then((answer) => {
      if (!open) return;
      if ("error" in answer) return setError(answer.error);
      const current = answer.versions.find((version) => version.isCurrent);
      setVersions(answer.versions);
      if (current) setDraft(current.text);
      else setError(t.gone);
    });
    return () => {
      open = false;
    };
  }, [place, lineId, variant, t.gone]);

  async function save() {
    if (!live) return;
    setBusy(true);
    setError(null);
    const answer = await saveQuestText(
      place,
      { lineId, variant },
      { text: draft, note: note.trim() || null, expectedVersion: live.version },
    );
    setBusy(false);
    if ("error" in answer) return setError(answer.error);
    onSaved(answer.version.lines);
  }

  async function restore(version: QuestTextVersion) {
    setBusy(true);
    setError(null);
    const answer = await restoreQuestText(place, { lineId: version.lineId, variant }, version.version);
    setBusy(false);
    if ("error" in answer) return setError(answer.error);
    onSaved([answer.version.lineId]);
  }

  // A split numbers its versions from 1 again, so the number alone does not tell two apart.
  const unsplit = (version: QuestTextVersion) =>
    version.lineId === live?.lineId ? "" : ` (${words.translate.unsplit})`;

  const changed = live !== undefined && draft.trim() !== "" && draft.trim() !== live.text;

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{fill(t.body, { lang: langName(lang) })}</DialogDescription>
        </DialogHeader>

        {live ? (
          <>
            <div className="grid gap-2">
              <label htmlFor="original-text" className="text-muted-foreground text-xs">
                {fill(t.label, { npc: line.npcName })}
              </label>
              <textarea
                id="original-text"
                autoFocus
                rows={8}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                className="border-input bg-transparent focus-visible:ring-ring/50 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-[3px] focus-visible:outline-none"
              />
              <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={catalogue.row.changeNote}
                aria-label={catalogue.row.changeNote}
                className="border-input bg-transparent w-full rounded-md border px-3 py-2 text-sm"
              />
            </div>

            <p className="text-muted-foreground text-xs">{t.wordsOnly}</p>
            {line.override !== null && <p className="text-xs text-amber-400">{t.overridden}</p>}

            {branchesOnPlayerGender(draft) && !line.playerGender && (
              <p className="text-muted-foreground text-xs">{words.override.genderedParent}</p>
            )}
          </>
        ) : error ? null : (
          <p className="text-muted-foreground text-sm">{words.loading}</p>
        )}

        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}

        {live && versions && versions.length > 1 && (
          <details>
            <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs">
              {fill(words.translate.versions, { n: versions.length })}
            </summary>
            <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs">
              {versions.map((version) => (
                <li key={`${version.lineId}|${version.version}`} className="text-muted-foreground flex items-baseline gap-2">
                  <span className="w-8 shrink-0 font-mono">v{version.version}</span>
                  <span className="min-w-0 truncate" title={version.text}>
                    {version.note ?? version.text}
                  </span>
                  {unsplit(version) && <span className="shrink-0">{unsplit(version)}</span>}
                  {version.isCurrent ? (
                    <span className="ml-auto shrink-0 text-emerald-400">{words.live}</span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void restore(version)}
                      aria-label={`${catalogue.row.makeLiveText}: v${version.version}${unsplit(version)}`}
                      className="hover:text-foreground ml-auto shrink-0 underline underline-offset-2"
                    >
                      {catalogue.row.makeLiveText}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {words.cancel}
          </Button>
          <Button disabled={busy || !changed} onClick={() => void save()}>
            {busy ? words.saving : words.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
