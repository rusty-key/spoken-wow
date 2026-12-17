"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { BarkSet } from "@/lib/barks/sets";
import { withLang } from "@/lib/lang";

/**
 * The game's voice sets its own type does not cover, such as a named NPC's, each given an NPC type
 * here. Saving writes the set's barks from the clips' transcripts, so they appear in the list above
 * to voice; the pack mutes the set once every clip it plays has a voiced bark. Shown only to
 * somebody who may configure voices: the list answers 403 to anybody else.
 */
export function BarkSets() {
  const place = usePlace();
  const router = useRouter();
  const [sets, setSets] = useState<BarkSet[] | null>(null);
  const [all, setAll] = useState(false);
  const [types, setTypes] = useState<Record<number, string>>({});
  const [status, setStatus] = useState<Record<number, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    fetch(withLang(place, "/api/barks/sets"), { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { sets: BarkSet[] } | null) => setSets(body?.sets ?? null))
      .catch(() => {});
    return () => controller.abort();
  }, [place]);

  if (!sets) return null;
  const shown = all ? sets : sets.filter((set) => set.type === null || set.edited);

  async function save(set: BarkSet) {
    const type = (types[set.setId] ?? set.type ?? "").trim();
    setStatus((current) => ({ ...current, [set.setId]: "Saving…" }));
    const response = await fetch(withLang(place, "/api/barks/sets"), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ setId: set.setId, type }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string; written?: number };
    if (!response.ok) {
      setStatus((current) => ({ ...current, [set.setId]: body.error ?? `Failed (${response.status})` }));
      return;
    }
    setSets((current) => current?.map((row) => (row.setId === set.setId ? { ...row, type, edited: true } : row)) ?? null);
    setStatus((current) => ({ ...current, [set.setId]: `Saved, ${body.written ?? 0} new barks` }));
    router.refresh();
  }

  return (
    <section className="mt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-lg font-semibold">Voice sets</h2>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={all} onChange={(event) => setAll(event.target.checked)} />
          Show the sets the game types too
        </label>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        A set with no type keeps the game&apos;s voice. Give it one, such as{" "}
        <code className="text-foreground">orc-male-thrall</code> after adding that flavor on /voices, and its
        clips appear above to voice. The pack replaces the game&apos;s voice once every clip has a take.
      </p>
      <table className="mt-4 w-full text-sm">
        <thead className="text-left text-muted-foreground">
          <tr>
            <th className="py-1 pr-3 font-normal">Set</th>
            <th className="py-1 pr-3 font-normal">NPCs</th>
            <th className="py-1 pr-3 font-normal">Clips</th>
            <th className="py-1 pr-3 font-normal">Type</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shown.map((set) => (
            <tr key={set.setId} className="border-t align-middle">
              <td className="py-1.5 pr-3 tabular-nums">{set.setId}</td>
              <td className="py-1.5 pr-3">
                {set.npcs.map((npc) => npc.name ?? npc.npcId).join(", ") || "none known"}
                {set.npcCount > set.npcs.length && ` and ${set.npcCount - set.npcs.length} more`}
              </td>
              <td className="py-1.5 pr-3 tabular-nums">
                {set.transcribed} of {set.clips} transcribed
              </td>
              <td className="py-1.5 pr-3">
                <Input
                  className="h-7 w-56"
                  placeholder="race-gender-flavor"
                  value={types[set.setId] ?? set.type ?? ""}
                  onChange={(event) => setTypes((current) => ({ ...current, [set.setId]: event.target.value }))}
                />
              </td>
              <td className="py-1.5">
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void save(set)}>
                    Save
                  </Button>
                  <span className="text-muted-foreground">{status[set.setId]}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
