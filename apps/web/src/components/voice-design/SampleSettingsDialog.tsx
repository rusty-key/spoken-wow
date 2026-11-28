"use client";

import { Loader2, Settings2 } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUiText } from "@/components/UiTextProvider";
import { ElevenLabsVoiceFields, type ElevenLabsModelOption, type ElevenLabsVoice } from "@/components/voices/GeneratorSettings";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

import { send, useWorkbench, type SlotSettings } from "./context";

const same = (a: ElevenLabsVoice, b: ElevenLabsVoice) => JSON.stringify([a.modelId, a.voiceSettings]) === JSON.stringify([b.modelId, b.voiceSettings]);

/** A slot's sample lines' model and voice settings: the viewer's own unless the team set the slot's. */
export default function SampleSettingsDialog({ slot, disabled }: { slot: string; disabled: boolean }) {
  const t = useUiText().voiceDesign;
  const { lang, own, sampleSettings, setSampleSettings } = useWorkbench();
  const current = sampleSettings[slot] ?? null;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ElevenLabsVoice>(current ?? own);
  const [models, setModels] = useState<ElevenLabsModelOption[] | null>(null);
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setDraft(current ?? own);
    setError(null);
    // Asked when opened, not with the page: the account read is ElevenLabs' and the page must not wait on it.
    if (models === null) {
      void send<{ models: ElevenLabsModelOption[] | null }>(withLang(lang, "/api/voices/design/models"), { method: "GET" })
        .then((answer) => setModels(answer.models ?? []))
        .catch(() => setModels([]));
    }
  };

  const act = async (what: "save" | "reset", work: () => Promise<SlotSettings | null>) => {
    setBusy(what);
    setError(null);
    try {
      setSampleSettings(slot, await work());
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };
  const url = withLang(lang, `/api/voices/design/settings/${encodeURIComponent(slot)}`);
  const save = () =>
    act("save", async () => {
      const { settings, rate } = await send<{ settings: ElevenLabsVoice; rate: number }>(url, { method: "PUT", body: draft });
      return { ...settings, rate };
    });
  const reset = () =>
    act("reset", async () => {
      await send(url, { method: "DELETE" });
      return null;
    });

  return (
    <>
      <button
        type="button"
        className={cn("bs-btn", current && "vd-btn-own")}
        aria-label={t.sampleSettings}
        title={current ? fill(t.sampleSettingsOwnTitle, { model: current.modelId }) : fill(t.sampleSettingsTitle, { model: own.modelId })}
        disabled={disabled}
        onClick={() => show(true)}
      >
        <Settings2 size={14} aria-hidden="true" />
        {current ? t.sampleSettingsOwn : null}
      </button>
      <Dialog open={open} onOpenChange={show}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{fill(t.sampleSettingsHeading, { slot })}</DialogTitle>
            <DialogDescription>{current ? t.sampleSettingsOwnLede : fill(t.sampleSettingsLede, { model: own.modelId })}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2 text-sm">
            <ElevenLabsVoiceFields draft={draft} setDraft={(update) => setDraft(update)} models={models} idPrefix="sample" />
          </div>
          {error ? (
            <p role="alert" className="text-destructive text-xs">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            {current ? (
              <button type="button" className="bs-btn bs-btn-text" disabled={busy !== null} onClick={() => void reset()}>
                {busy === "reset" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                {t.sampleSettingsReset}
              </button>
            ) : null}
            <button
              type="button"
              className="bs-btn bs-btn-primary"
              disabled={busy !== null || (current ? same(draft, current) : same(draft, own))}
              onClick={() => void save()}
            >
              {busy === "save" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
              {t.sampleSettingsSave}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
