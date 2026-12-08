"use client";

/**
 * Says a team's override was saved over an original that has since changed, and answers it:
 * saving the same text again marks the new original as seen, and dropping goes back to it.
 */
import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { LiteButton } from "@/components/LiteControls";
import { useUiText } from "@/components/UiTextProvider";
import { dropTextOverride, saveTextOverride } from "@/lib/text-overrides/client";
import type { NarratedSource } from "@/lib/text-overrides/types";

export default function TextOverrideDrift({
  source,
  lineId,
  text,
  onAnswered,
}: {
  source: NarratedSource;
  lineId: string;
  text: string;
  onAnswered: () => void;
}) {
  const place = usePlace();
  const t = useUiText().catalogue.drift;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function answer(request: () => Promise<Response>) {
    setBusy(true);
    setError(null);
    try {
      const response = await request().catch(() => null);
      if (response?.ok) {
        onAnswered();
        return;
      }
      const body = (await response?.json().catch(() => null)) as { error?: string } | null;
      setError(body?.error ?? t.failed);
    } finally {
      // Only once the refusal is read: a retry started sooner would have its error overwritten.
      setBusy(false);
    }
  }

  return (
    <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-amber-300">
      {t.changedLine}
      <LiteButton disabled={busy} onClick={() => void answer(() => saveTextOverride(place, source, lineId, text))}>
        {t.keep}
      </LiteButton>
      <LiteButton disabled={busy} onClick={() => void answer(() => dropTextOverride(place, source, lineId))}>
        {t.drop}
      </LiteButton>
      {error ? (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      ) : null}
    </span>
  );
}
