"use client";

/** Makes a slot's next version from a voice already in the viewer's ElevenLabs account. */
import { Library, Loader2 } from "lucide-react";
import { useState } from "react";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import type { Design } from "@/lib/voice-design/types";

import { send, useWorkbench } from "./context";

type AccountVoice = { voiceId: string; name: string; category: string };

export default function PickVoice({ slot }: { slot: string }) {
  const t = useUiText().voiceDesign;
  const { lang, keys, updateDesign } = useWorkbench();
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<AccountVoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(withLang(lang, "/api/voices/account"), { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? `${response.status}`);
      setVoices(body.voices);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setOpen(false);
    } finally {
      setBusy(false);
    }
  }

  async function pick(voice: AccountVoice) {
    setOpen(false);
    setBusy(true);
    setError(null);
    try {
      const { design } = await send<{ design: Design }>(withLang(lang, "/api/voices/design/pick"), { body: { slot, voiceId: voice.voiceId } });
      updateDesign(design);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    // The slot's header folds on a click, and React carries the list's clicks out of its portal to it.
    <div className="vd-pick" onClick={(event) => event.stopPropagation()}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && voices === null) void load();
        }}
      >
        <PopoverTrigger asChild>
          <button type="button" className="bs-btn" title={t.pickVoiceTitle} disabled={busy || !keys.elevenlabs}>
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
                  <CommandItem key={voice.voiceId} value={`${voice.name} ${voice.voiceId}`} className="text-xs" onSelect={() => void pick(voice)}>
                    <span className="min-w-0 flex-1 truncate">{voice.name}</span>
                    <span className="text-muted-foreground shrink-0">{voice.category}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {error ? (
        <p role="alert" className="vd-error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
