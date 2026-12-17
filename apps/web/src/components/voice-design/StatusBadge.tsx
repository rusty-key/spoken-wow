"use client";

import { useUiText } from "@/components/UiTextProvider";
import type { Doneness } from "@/lib/voice-design/groups";

type Words = { statusNone: string; statusPending: string; statusNeedsWork: string; statusGood: string };

/** How far a slot has got, in words: the badge, the filter chips and the race index all say it alike. */
export const donenessLabels = (t: Words): Record<Doneness, string> => ({
  none: t.statusNone,
  pending: t.statusPending,
  "needs-work": t.statusNeedsWork,
  good: t.statusGood,
});

export default function StatusBadge({ doneness }: { doneness: Doneness }) {
  const label = donenessLabels(useUiText().voiceDesign);
  return (
    <span className="vd-badge" data-status={doneness}>
      {label[doneness]}
    </span>
  );
}
