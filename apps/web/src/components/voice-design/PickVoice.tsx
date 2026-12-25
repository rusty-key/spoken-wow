"use client";

/** Makes a slot's next version from a voice already in the viewer's ElevenLabs account. */
import { Library, Loader2 } from "lucide-react";
import { useState } from "react";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import type { Design } from "@/lib/voice-design/types";
import type { AccountVoice } from "@/lib/voices/elevenlabs";

import { fill } from "@/lib/site-text/format";

import { send, useWorkbench, useWorkbenchPlace } from "./context";
import ErrorText from "./ErrorText";
import InlineConfirm from "./InlineConfirm";

/** `quiet` once the slot has a version: designing the next one is the usual way on, not this. */
export default function PickVoice({ slot, quiet = false }: { slot: string; quiet?: boolean }) {
  const t = useUiText().voiceDesign;
  const { lang, keys, updateDesign } = useWorkbench();
  const place = useWorkbenchPlace();
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<AccountVoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Picking makes a version at once, so the choice is asked about first.
  const [chosen, setChosen] = useState<AccountVoice | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  const load = () =>
    run(async () => {
      const response = await fetch(withLang(place, "/api/voices/account"), { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? `${response.status}`);
      setVoices(body.voices);
    });

  const pick = (voice: AccountVoice) => {
    setChosen(null);
    return run(async () => {
      const { design } = await send<{ design: Design }>(withLang(place, "/api/voices/design/pick"), { body: { slot, voiceId: voice.voiceId } });
      updateDesign(design);
    });
  };

  return (
    // The slot's header folds on a click, and React carries the list's clicks out of its portal to it.
    <div className="vd-slot-actions" onClick={(event) => event.stopPropagation()}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && voices === null) void load();
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className={quiet ? "bs-btn bs-btn-text" : "bs-btn"} title={t.pickVoiceTitle} disabled={busy || !keys.elevenlabs}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Library size={14} aria-hidden="true" />}
            {t.pickVoice}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-0">
          <Command>
            <CommandInput placeholder={t.pickVoiceSearch} className="h-8 text-xs" />
            <CommandList>
              <CommandEmpty className="py-3 text-center text-xs">{voices === null ? t.pickVoiceLoading : t.pickVoiceNone}</CommandEmpty>
              <CommandGroup>
                {(voices ?? []).map((voice) => (
                  <CommandItem
                    key={voice.voiceId}
                    value={`${voice.name} ${voice.voiceId}`}
                    className="text-xs"
                    onSelect={() => {
                      setOpen(false);
                      setChosen(voice);
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">{voice.name}</span>
                    <span className="text-muted-foreground shrink-0">{voice.category}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {chosen ? (
        <InlineConfirm
          question={fill(t.pickVoiceConfirm, { slot, name: chosen.name })}
          label={t.pickVoiceGo}
          open
          danger={false}
          Icon={Library}
          onCancel={() => setChosen(null)}
          onConfirm={() => void pick(chosen)}
          trigger={null}
        />
      ) : null}
      {error ? <ErrorText message={error} /> : null}
    </div>
  );
}
