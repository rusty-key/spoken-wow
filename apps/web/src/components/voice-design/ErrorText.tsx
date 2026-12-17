"use client";

import { useUiText } from "@/components/UiTextProvider";

type Words = { errorVoiceSlots: string; errorCredits: string; errorBusy: string };

/**
 * What a volunteer can do about the provider errors they meet most, ahead of the raw message. The raw
 * message stays, small: it is what the admin needs when the line does not fit.
 */
export function recovery(message: string, t: Words): string | null {
  if (/voice_limit|voice limit|maximum (number of )?voices|too many voices|voice slots?/i.test(message)) return t.errorVoiceSlots;
  if (/quota|insufficient|not enough credits|credits? (left|remaining)/i.test(message)) return t.errorCredits;
  if (/\b429\b|rate.?limit|too many requests|resource_exhausted|overloaded|\b503\b/i.test(message)) return t.errorBusy;
  return null;
}

export default function ErrorText({ message, className = "vd-error" }: { message: string; className?: string }) {
  const t = useUiText().voiceDesign;
  const fix = recovery(message, t);
  return (
    <p role="alert" className={className}>
      {fix ?? message}
      {fix ? <span className="vd-error-detail">{message}</span> : null}
    </p>
  );
}
