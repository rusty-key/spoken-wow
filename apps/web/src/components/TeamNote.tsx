"use client";

import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import type { ViewedTeam } from "@/lib/teams/viewing";
import { cn } from "@/lib/utils";

/** While the header's pick is a team the visitor does not work in: that view is read-only. */
export default function TeamNote({ viewed, className = "mb-3" }: { viewed: ViewedTeam | null; className?: string }) {
  const t = useUiText().catalogue.team;
  if (viewed === null || viewed.own) return null;
  return <p className={cn("text-muted-foreground text-sm", className)}>{fill(t.listening, { name: viewed.name })}</p>;
}
