"use client";

/**
 * Says an override was saved over an original that has since changed, and answers it: saving the
 * same text again marks the new original as seen, and dropping goes back to it.
 */
import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { LiteButton } from "@/components/LiteControls";
import { dropOverride, saveOverride } from "@/lib/quests/override-client";

export default function OverrideDrift({
  file,
  lineId,
  text,
  onAnswered,
}: {
  /** Where the override is stored, which a voice's row inherits from its line's. */
  file: string;
  lineId: string;
  text: string;
  onAnswered: () => void;
}) {
  const t = useUiText().catalogue.drift;
  const place = usePlace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(request: () => Promise<Response>) {
    setBusy(true);
    setError(null);
    const response = await request().catch(() => null);
    setBusy(false);
    if (response?.ok) {
      onAnswered();
      return;
    }
    const body = (await response?.json().catch(() => null)) as { error?: string } | null;
    setError(body?.error ?? t.failed);
  }

  return (
    <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-amber-300">
      {t.changed}
      <LiteButton disabled={busy} onClick={() => void answer(() => saveOverride(place, file, lineId, text))}>
        {t.keep}
      </LiteButton>
      <LiteButton disabled={busy} onClick={() => void answer(() => dropOverride(place, file))}>
        {t.drop}
      </LiteButton>
      {error ? <span className="text-destructive">{error}</span> : null}
    </span>
  );
}
