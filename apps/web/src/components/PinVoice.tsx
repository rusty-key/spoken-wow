"use client";

import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { send } from "@/lib/send";

/** Pins one voice to fish.audio for the viewer alone. */
export default function PinVoice({
  voice,
  pinned,
  onChange,
}: {
  voice: string;
  pinned: boolean;
  onChange: (pinned: boolean) => void;
}) {
  const place = usePlace();
  const words = useUiText().voices.reference;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: boolean) {
    setBusy(true);
    setError(null);
    const result = await send(withLang(place, `/api/voices/${voice}/pin`), "PUT", { pinned: next });
    setBusy(false);
    if (result.ok) onChange(next);
    else setError(result.error);
  }

  return (
    <div className="mt-3 grid gap-1 text-sm">
      <div className="flex items-start gap-2">
        <Checkbox
          id={`${voice}-pinned`}
          checked={pinned}
          disabled={busy}
          onCheckedChange={(on) => save(on === true)}
        />
        <Label htmlFor={`${voice}-pinned`} className="grid gap-0.5 text-xs font-normal">
          <span className="font-medium">{words.alwaysUse}</span>
          <span className="text-muted-foreground">{words.pinNote}</span>
        </Label>
      </div>
      {error && (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      )}
    </div>
  );
}
