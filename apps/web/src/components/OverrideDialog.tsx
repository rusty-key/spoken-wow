"use client";

import { useState } from "react";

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
import { cuesIn } from "@/lib/contributions/text-hints";
import { branchesOnPlayerGender } from "@/lib/player-words";
import { OverrideError, rewriteHasInvalidChars, validateRewrite } from "@/lib/quests/override";
import { dropOverride, saveOverride } from "@/lib/quests/override-client";
import { INVALID_CHARS } from "@/lib/text-gate";
import type { ResultLine } from "@/lib/search";
import { fill } from "@/lib/site-text/format";
import { isModelVoice } from "@/lib/voices/voices";

type Props = {
  /** The line being rewritten, or null when the dialog is closed. */
  line: ResultLine | null;
  /** The viewer generates with a fish.audio S3 model, the one that performs a cue as written. */
  s3?: boolean;
  onSaved: (file: string, text: string | null) => void;
  /** Text with a `$G` branch was written to the moment's lines rather than this file's override. */
  onRewritten: () => void;
  onCancel: () => void;
};

/**
 * Rewriting what a line says out loud.
 *
 * A dialog rather than an in-place form, unlike the lexicon editor's rows: this table is
 * `table-fixed` with an explicit colgroup, so a form opened inside a cell inherits a column
 * width it needs to escape - the problem LexiconEditor documents from the other side.
 *
 * The corpus text is shown beside the draft rather than replaced by it, because the useful
 * question while editing is "what did it say before", and because the corpus text is the thing
 * this can always be reverted to.
 */
export default function OverrideDialog({ line, s3 = false, onSaved, onRewritten, onCancel }: Props) {
  const words = useUiText().catalogue.dialogs;
  const t = words.override;
  const lang = useLang();
  const place = usePlace();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Which line the draft belongs to, so opening a different row reseeds it. Cheaper and less
  // fragile than an effect keyed on the line, which would fight the user's own typing.
  const [seeded, setSeeded] = useState<string | null>(null);

  if (!line) return null;

  if (seeded !== line.key) {
    setSeeded(line.key);
    setDraft(line.override ?? line.text);
    setError(null);
    return null;
  }

  const dirty = draft !== (line.override ?? line.text);
  // Whether this rewrite is what makes the line voiceable, asked of its live state rather
  // than the corpus's baked flag - otherwise a narrated line, which is already voiceable,
  // would claim every edit rescued it.
  // No rewrite rescues a line in a model slot, which is refused for its voice, not its text.
  const rescues = !line.voiceable && !isModelVoice(line.voice) && !rewriteHasInvalidChars(draft, lang, line.game);
  const gendered = branchesOnPlayerGender(draft);

  async function send(method: "PUT" | "DELETE") {
    if (!line) return;
    setBusy(true);
    setError(null);

    try {
      if (method === "PUT") {
        // Checked here so the message lands next to the field, and again on the server
        // because that is the copy that counts.
        validateRewrite({ file: line.audioPath, lineId: line.lineId, text: draft }, lang, line.game);
      }

      const response = await (method === "PUT"
        ? saveOverride(place, line.audioPath, line.lineId, draft)
        : dropOverride(place, line.audioPath));

      const body = (await response.json().catch(() => ({}))) as { error?: string; files?: string[] };
      if (!response.ok) {
        setError(body.error ?? `request failed (${response.status})`);
        return;
      }
      if (body.files) {
        onRewritten();
        return;
      }
      onSaved(line.audioPath, method === "PUT" ? draft.trim() : null);
    } catch (problem) {
      setError(problem instanceof OverrideError ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.body}</DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <label htmlFor="override-text" className="text-muted-foreground text-xs">
            {fill(t.spokenText, { npc: line.npcName, file: line.audioPath })}
          </label>
          <textarea
            id="override-text"
            autoFocus
            rows={6}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="border-input bg-transparent focus-visible:ring-ring/50 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-[3px] focus-visible:outline-none"
          />
        </div>

        {line.override && (
          <div className="grid gap-1">
            <span className="text-muted-foreground text-xs">{t.corpusSays}</span>
            <p className="text-muted-foreground bg-muted/40 max-h-24 overflow-y-auto rounded-md px-3 py-2 text-xs whitespace-pre-wrap">
              {line.text}
            </p>
          </div>
        )}

        {rescues && (
          <p className="text-xs text-emerald-400">
            {fill(t.rescued, { chars: INVALID_CHARS })}
          </p>
        )}

        {gendered && (
          <p className="text-muted-foreground text-xs">
            {line.playerGender ? t.genderedChild : t.genderedParent}
          </p>
        )}

        {s3 && cuesIn(draft, lang).map((cue) => (
          <p key={cue} className="text-muted-foreground text-xs">
            {fill(t.cue, { cue })}
          </p>
        ))}

        {error && (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        )}

        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            disabled={busy || !line.override}
            onClick={() => void send("DELETE")}
            title={line.override ? t.revertTitle : t.revertNothing}
          >
            {t.revert}
          </Button>
          <span className="flex gap-2">
            <Button variant="ghost" onClick={onCancel} disabled={busy}>
              {words.cancel}
            </Button>
            <Button disabled={busy || !dirty} onClick={() => void send("PUT")}>
              {busy ? words.saving : words.save}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
