"use client";

import { useEffect, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { callStories, type StoryAnswer } from "./client";

type Version = {
  version: number;
  isCurrent: boolean;
  origin: "uploaded" | "edited";
  editedByName: string | null;
  note: string | null;
  createdAt: string;
};

/** Stays open while it restores: the answer replaces the text on the page under it. */
export function HistoryDialog({
  id,
  blocked,
  onRestored,
  onClose,
}: {
  id: string;
  /** Why nothing can be restored now, or null. */
  blocked: string | null;
  onRestored: (story: StoryAnswer) => void;
  onClose: () => void;
}) {
  const place = usePlace();
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let left = false;
    void callStories<{ items: Version[] }>(place, `${id}/versions`).then((answer) => {
      if (left) return;
      if (answer.ok) setVersions(answer.data.items);
      else setError(answer.error);
    });
    return () => {
      left = true;
    };
  }, [id, place]);

  async function restore(version: number) {
    setBusy(true);
    setError(null);
    const answer = await callStories<StoryAnswer>(place, `${id}/restore`, "POST", { version });
    setBusy(false);
    if (answer.ok) onRestored(answer.data);
    else setError(answer.error);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="bs max-w-2xl" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Versions</DialogTitle>
        </DialogHeader>
        {blocked && <p className="text-muted-foreground text-sm">{blocked}</p>}
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {!versions && !error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {versions && (
          <div className="max-h-[60vh] overflow-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th>Version</th>
                  <th>By</th>
                  <th>When</th>
                  <th>Note</th>
                  <th>
                    <span className="sr-only">Restore</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {versions.map((each) => (
                  <tr key={each.version}>
                    <td className="tabular-nums">{each.version}</td>
                    <td>
                      {each.editedByName ?? "Removed account"}
                      {each.origin === "uploaded" && <span className="text-muted-foreground"> (API)</span>}
                    </td>
                    <td>{new Date(each.createdAt).toLocaleString()}</td>
                    <td className="break-words">{each.note}</td>
                    <td className="text-right">
                      {each.isCurrent ? (
                        <span className="text-muted-foreground">Current</span>
                      ) : (
                        <button
                          type="button"
                          className="bs-btn bs-btn-text"
                          disabled={busy || blocked !== null}
                          aria-label={`Restore version ${each.version}`}
                          onClick={() => void restore(each.version)}
                        >
                          Restore
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
