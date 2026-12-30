"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Teller } from "@/lib/stories/tellers";

import { callStories } from "./client";
import { TELLER_WORDS, tellerName } from "./words";

/** Which races and genders stories are voiced for, and in which voice. Site admins only. */
export function TellersDialog({ onClose }: { onClose: () => void }) {
  const place = usePlace();
  const router = useRouter();
  const names = useUiText().catalogue.facets;
  const [tellers, setTellers] = useState<Teller[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let left = false;
    void callStories<{ tellers: Teller[] }>(place, "tellers").then((answer) => {
      if (left) return;
      if (answer.ok) setTellers(answer.data.tellers);
      else setError(answer.error);
    });
    return () => {
      left = true;
    };
  }, [place]);

  const change = (teller: Teller, to: Partial<Teller>) =>
    setTellers((current) => current?.map((each) => (each === teller ? { ...each, ...to } : each)) ?? null);

  async function save() {
    setSaving(true);
    setError(null);
    const rows = tellers!.map(({ race, gender, flavor, enabled }) => ({ race, gender, flavor, enabled }));
    const answer = await callStories(place, "tellers", "PUT", { tellers: rows });
    setSaving(false);
    if (!answer.ok) return setError(answer.error);
    // The list behind counts the clips of the tellers it was rendered with.
    router.refresh();
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bs max-w-2xl">
        <DialogHeader>
          <DialogTitle>Tellers</DialogTitle>
          <DialogDescription>
            A story is voiced once for each teller switched on here who can tell it. Without a voice type, a teller is skipped.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        {!tellers && !error && <p className="text-muted-foreground text-sm">Loading…</p>}
        {tellers && (
          <div className="max-h-[60vh] overflow-auto">
            <table className="bs-table">
              <thead>
                <tr>
                  <th>Teller</th>
                  <th>Side</th>
                  <th>Voice type</th>
                </tr>
              </thead>
              <tbody>
                {tellers.map((teller) => {
                  const name = tellerName(`${teller.race}-${teller.gender}`, names);
                  return (
                    <tr key={`${teller.race}-${teller.gender}`}>
                      <td>
                        <label className="cat-check">
                          <input
                            type="checkbox"
                            checked={teller.enabled}
                            onChange={(event) => change(teller, { enabled: event.target.checked })}
                          />
                          {name}
                        </label>
                      </td>
                      <td className="leading-7">{TELLER_WORDS[teller.side]}</td>
                      <td>
                        <select
                          className="cat-select"
                          aria-label={`Voice type of ${name}`}
                          value={teller.flavor ?? ""}
                          onChange={(event) => change(teller, { flavor: event.target.value || null })}
                        >
                          <option value="">None</option>
                          {teller.flavors.map((flavor) => (
                            <option key={flavor} value={flavor}>
                              {flavor}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <DialogFooter>
          <button type="button" className="bs-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="bs-btn bs-btn-primary" disabled={!tellers || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
