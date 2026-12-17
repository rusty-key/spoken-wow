"use client";

import { useMemo } from "react";

import { barksSection } from "@/components/barks/sections";
import { Explorer } from "@/components/places/Explorer";
import { useUiText } from "@/components/UiTextProvider";

/** The barks explorer, configured on the client: a section carries functions, which a server page cannot pass. */
export function BarksExplorer({ types, ai }: { types: string[]; ai: boolean }) {
  const words = useUiText().sectionLabels.barks;
  const section = useMemo(() => barksSection(types, words), [types, words]);
  return <Explorer section={section} ai={ai} />;
}
