"use client";

import { useMemo } from "react";

import { barksSection } from "@/components/barks/sections";
import { Explorer } from "@/components/places/Explorer";
import { useUiText } from "@/components/UiTextProvider";
import type { TeamView } from "@/lib/teams/view";

/** The barks explorer, configured on the client, as BossesExplorer is. */
export function BarksExplorer({ types, ...view }: { types: string[] } & TeamView) {
  const words = useUiText().sectionLabels.barks;
  const section = useMemo(() => barksSection(types, words), [types, words]);
  return <Explorer section={section} {...view} />;
}
