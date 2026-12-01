"use client";

/**
 * Fill a slot with a voice already in the caller's ElevenLabs account: one designed in their
 * dashboard or added from the voice library, rather than cloned here from clips.
 *
 * The slot points at the voice's id and nothing in the account is renamed, so a premade voice
 * or one already filling another slot can be chosen as well.
 */
import { Library, Loader2 } from "lucide-react";
import { useState } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { cloneName } from "@/lib/voices/clone-name";

type AccountVoice = {
  voiceId: string;
  name: string;
  category: string;
  /** The clone name it already answers to, if it fills a slot. */
  slot: string | null;
};

export default function AccountVoicePicker({
  voice,
  exists,
  disabled,
  onAdopted,
}: {
  voice: string;
  /** Whether the slot already has a voice, which choosing another one stops using. */
  exists: boolean;
  disabled?: boolean;
  onAdopted: () => void;
}) {
  const lang = useLang();
  const place = usePlace();
  const words = useUiText().voices.accountVoice;
  const target = cloneName(voice, lang);
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<AccountVoice[] | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<AccountVoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(withLang(place, `/api/voices/account?slot=${encodeURIComponent(voice)}`), { cache: "no-store" });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? fill(words.listFailed, { status: response.status }));
      setVoices(body.voices);
      setPointed(body.pointed);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setOpen(false);
    } finally {
      setLoading(false);
    }
  }

  async function adopt(picked: AccountVoice) {
    setPending(null);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(withLang(place, `/api/voices/${voice}/adopt`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceId: picked.voiceId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? fill(words.useFailed, { name: picked.name, status: response.status }));
      if (body.warning) setError(body.warning);
      // Which voice the slot uses changed, so the list read before marks the wrong one.
      setVoices(null);
      onAdopted();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  function pick(picked: AccountVoice) {
    setOpen(false);
    // Setting this slot's voice aside is worth a second look.
    if (exists) setPending(picked);
    else adopt(picked);
  }

  return (
    <>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next && voices === null) load();
        }}
      >
        <PopoverTrigger asChild>
          <Button variant="outline" size="xs" disabled={disabled || busy}>
            {busy || loading ? <Loader2 className="animate-spin" /> : <Library />}
            {words.useVoice}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-80 p-0">
          <Command>
            <CommandInput placeholder={words.search} className="h-8 text-xs" />
            <CommandList>
              <CommandEmpty className="py-3 text-center text-xs">
                {loading ? words.loading : words.nothing}
              </CommandEmpty>
              <CommandGroup>
                {(voices ?? []).map((candidate) => {
                  const current = pointed ? candidate.voiceId === pointed : candidate.name === target;
                  return (
                  <CommandItem
                    key={candidate.voiceId}
                    value={`${candidate.name} ${candidate.voiceId}`}
                    disabled={current}
                    className="text-xs"
                    onSelect={() => pick(candidate)}
                  >
                    <span className="min-w-0 flex-1 truncate">{candidate.name}</span>
                    <span className="text-muted-foreground shrink-0">
                      {current
                        ? words.thisSlot
                        : candidate.slot
                          ? words.fillsSlot
                          : candidate.category}
                    </span>
                  </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>

      {pending && (
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-amber-400">{fill(words.pointConfirm, { name: pending.name })}</span>
          <Button variant="destructive" size="xs" onClick={() => adopt(pending)}>
            {words.confirm}
          </Button>
          <Button variant="ghost" size="xs" onClick={() => setPending(null)}>
            {words.cancel}
          </Button>
        </span>
      )}

      {error && (
        <p role="alert" className="text-destructive w-full text-xs">
          {error}
        </p>
      )}
    </>
  );
}
