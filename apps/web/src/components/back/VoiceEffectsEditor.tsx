"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { effectKeyProblem, type EffectsMap } from "@/lib/voices/effects-keys";

type Row = { key: string; effects: string };

const toRows = (map: EffectsMap): Row[] => Object.entries(map).map(([key, effects]) => ({ key, effects }));

/** The page's language and team, saved whole: a row removed here is removed there. */
export default function VoiceEffectsEditor({ initial }: { initial: EffectsMap }) {
  const t = useUiText().admin.voiceEffects;
  const toast = useToast();
  const place = usePlace();
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const [busy, setBusy] = useState(false);

  // Save drops a row without a key and keeps only the last of a repeated one, so both block it.
  const seen = new Set<string>();
  const problems = rows.map((row) => {
    const key = row.key.trim();
    if (!key) return row.effects.trim() ? t.missingKey : null;
    if (seen.has(key)) return t.duplicateKey;
    seen.add(key);
    return effectKeyProblem(key);
  });

  async function save() {
    setBusy(true);
    const effects = Object.fromEntries(rows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.effects]));
    const response = await fetch(withLang(place, "/api/voices/effects"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ effects }),
    });
    setBusy(false);
    const body = (await response.json().catch(() => ({}))) as { effects?: EffectsMap; error?: string };
    if (!response.ok || !body.effects) {
      toast({ tone: "error", title: t.saveFailed, detail: body.error });
      return;
    }
    setRows(toRows(body.effects));
    toast({ tone: "info", title: t.saved });
  }

  return (
    <section className="space-y-4">
      <p className="text-muted-foreground font-mono text-xs whitespace-pre-line">{t.format}</p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-sm">{t.empty}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-muted-foreground text-left align-top">
              <th className="w-64 py-2 pr-3 font-normal">{t.key}</th>
              <th className="py-2 pr-3 font-normal">{t.settings}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const problem = problems[i];
              const set = (patch: Partial<Row>) => setRows(rows.map((other, j) => (j === i ? { ...other, ...patch } : other)));
              return (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-3">
                    <Input value={row.key} aria-label={t.key} aria-invalid={problem !== null} placeholder="scourge-female" onChange={(event) => set({ key: event.target.value })} />
                    {problem && <p className="text-destructive mt-1 text-xs">{problem}</p>}
                  </td>
                  <td className="py-1 pr-3">
                    <Input value={row.effects} aria-label={t.settings} className="font-mono" placeholder="lowshelf=120:-1.5;double=-15:8:18:27;reverb=-20:60:0.35:3500" onChange={(event) => set({ effects: event.target.value })} />
                  </td>
                  <td className="py-1">
                    <Button variant="ghost" size="icon" aria-label={t.remove} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="flex gap-2">
        <Button variant="outline" onClick={() => setRows([...rows, { key: "", effects: "" }])}>
          <Plus className="size-4" />
          {t.add}
        </Button>
        <Button disabled={busy || problems.some(Boolean)} onClick={save}>
          {t.save}
        </Button>
      </div>
    </section>
  );
}
