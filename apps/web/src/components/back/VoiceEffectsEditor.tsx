"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { BUILTIN } from "@/lib/lang";
import { effectKeyProblem, type EffectsMap } from "@/lib/voices/effects-keys";

type Row = { key: string; effects: string };

const toRows = (map: EffectsMap): Row[] => Object.entries(map).map(([key, effects]) => ({ key, effects }));

/** One language's voice effects at a time, saved whole: a row removed here is removed there. */
export default function VoiceEffectsEditor({ initialLang }: { initialLang: string }) {
  const t = useUiText().admin.voiceEffects;
  const toast = useToast();
  const [lang, setLang] = useState(initialLang);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // A reply for a language no longer selected would put its rows under the new one, and the
  // next save would write them there.
  const current = useRef(lang);

  useEffect(() => {
    current.current = lang;
    setRows(null);
    setLoadFailed(false);
    void (async () => {
      const response = await fetch(`/api/voices/effects?lang=${lang}`).catch(() => null);
      const body = response?.ok ? ((await response.json().catch(() => null)) as { effects: EffectsMap } | null) : null;
      if (current.current !== lang) return;
      // Rows left null keep Save off: an empty table saved after a failed load would delete every effect.
      if (body?.effects) setRows(toRows(body.effects));
      else setLoadFailed(true);
    })();
  }, [lang]);

  const keyProblem = (row: Row, i: number): string | null => {
    const key = row.key.trim();
    if (!key) return row.effects.trim() ? t.missingKey : null;
    if (rows!.some((other, j) => j < i && other.key.trim() === key)) return t.duplicateKey;
    return effectKeyProblem(key);
  };
  const blocked = !rows || rows.some((row, i) => keyProblem(row, i) !== null);

  async function save() {
    if (!rows) return;
    setBusy(true);
    const effects = Object.fromEntries(rows.filter((row) => row.key.trim()).map((row) => [row.key.trim(), row.effects]));
    const response = await fetch(`/api/voices/effects?lang=${lang}`, {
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
      <div className="flex items-end gap-3">
        <div>
          <Label htmlFor="voice-effects-lang">{t.language}</Label>
          <select id="voice-effects-lang" disabled={busy} className="border-input bg-background mt-1 block h-8 rounded-md border px-2 text-sm" value={lang} onChange={(event) => setLang(event.target.value)}>
            {BUILTIN.map((language) => (
              <option key={language.code} value={language.code}>
                {language.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-muted-foreground font-mono text-xs whitespace-pre-line">{t.format}</p>
      {loadFailed ? (
        <p className="text-destructive rounded-lg border border-dashed p-6 text-sm">{t.loadFailed}</p>
      ) : rows === null ? null : rows.length === 0 ? (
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
              const problem = keyProblem(row, i);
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
        <Button variant="outline" disabled={!rows} onClick={() => rows && setRows([...rows, { key: "", effects: "" }])}>
          <Plus className="size-4" />
          {t.add}
        </Button>
        <Button disabled={blocked || busy} onClick={save}>
          {t.save}
        </Button>
      </div>
    </section>
  );
}
