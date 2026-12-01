"use client";

import { Loader2, Settings2 } from "lucide-react";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUiText } from "@/components/UiTextProvider";
import { ElevenLabsVoiceFields, type ElevenLabsModelOption } from "@/components/voices/GeneratorSettings";
import { withLang, type Lang, type Place } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";
import type { PricedSettings, SampleSettings } from "@/lib/voice-design/sample-settings";

import { send, useWorkbench, useWorkbenchPlace } from "./context";

const pick = ({ modelId, voiceSettings }: SampleSettings): SampleSettings => ({ modelId, voiceSettings });
const same = (a: SampleSettings, b: SampleSettings) => JSON.stringify(pick(a)) === JSON.stringify(pick(b));

/**
 * Asked on the first open, not with the page, so ElevenLabs never holds up its load; then shared by
 * every card's dialog, a reopen mid-request included.
 */
const modelsAsked = new Map<Lang, Promise<ElevenLabsModelOption[] | null>>();
function accountModels(place: Place): Promise<ElevenLabsModelOption[] | null> {
  let asked = modelsAsked.get(place.lang);
  if (!asked) {
    asked = send<{ models: ElevenLabsModelOption[] | null }>(withLang(place, "/api/voices/design/models"), { method: "GET" })
      .then((answer) => answer.models)
      .catch(() => null)
      .then((models) => {
        // Unread is not kept: a passing failure must not leave every dialog without models until a reload.
        if (models === null) modelsAsked.delete(place.lang);
        return models;
      });
    modelsAsked.set(place.lang, asked);
  }
  return asked;
}

/**
 * A slot's sample lines' model and voice settings: the voicer's own unless the team set the slot's.
 * Only the holder voices, so only the holder is told "your own".
 */
export default function SampleSettingsDialog({ slot, holds, disabled }: { slot: string; holds: boolean; disabled: boolean }) {
  const t = useUiText().voiceDesign;
  const { lang, own, sampleSettings, setSampleSettings } = useWorkbench();
  const place = useWorkbenchPlace();
  const current = sampleSettings[slot] ?? null;
    const [title, lede] = current
    ? [fill(t.sampleSettingsOwnTitle, { model: current.modelId }), t.sampleSettingsOwnLede]
    : holds
      ? [fill(t.sampleSettingsTitle, { model: own.modelId }), fill(t.sampleSettingsLede, { model: own.modelId })]
      : [t.sampleSettingsHolderTitle, t.sampleSettingsHolderLede];
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SampleSettings>(() => pick(own));
  const [models, setModels] = useState<ElevenLabsModelOption[] | null>(null);
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = (next: boolean) => {
    setOpen(next);
    if (!next) return;
    setDraft(pick(current ?? own));
    setError(null);
    void accountModels(place).then(setModels);
  };

  const act = async (what: "save" | "reset", work: () => Promise<PricedSettings | null>) => {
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
  const url = withLang(place, `/api/voices/design/settings/${encodeURIComponent(slot)}`);
  const save = () =>
    act("save", async () => {
      const { settings } = await send<{ settings: PricedSettings }>(url, { method: "PUT", body: draft });
      return settings;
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
        title={title}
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
            <DialogDescription>{lede}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[8rem_1fr] items-center gap-x-3 gap-y-2 text-sm">
            <ElevenLabsVoiceFields draft={draft} setDraft={setDraft} models={models} idPrefix="sample" />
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
              // Unset, saving pins the settings as they are, even if they match the voicer's own today.
              disabled={busy !== null || (current !== null && same(draft, current))}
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
