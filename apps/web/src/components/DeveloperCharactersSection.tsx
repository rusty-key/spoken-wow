"use client";

import { useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { DeveloperCharacter } from "@/lib/developer-characters/store";
import type { TeamRef } from "@/lib/teams/store";

/** The profile's "My characters": what a team member asks to have tagged in game. */
export default function DeveloperCharactersSection({
  teams,
  initial,
}: {
  teams: TeamRef[];
  initial: DeveloperCharacter[];
}) {
  const t = useUiText().profile.characters;
  const [characters, setCharacters] = useState(initial);
  const [guid, setGuid] = useState("");
  const [label, setLabel] = useState("");
  const [team, setTeam] = useState(teams[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(url: string, init: RequestInit): Promise<unknown> {
    setBusy(true);
    setError(null);
    const response = await fetch(url, init).catch(() => null);
    setBusy(false);
    const body = (await response?.json().catch(() => null)) as { error?: string } | null;
    if (!response?.ok) {
      setError(body?.error ?? t.failed);
      return null;
    }
    return body;
  }

  async function add() {
    const added = (await send("/api/profile/characters", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ team, guid: guid.trim(), label }),
    })) as DeveloperCharacter | null;
    if (!added) return;
    setCharacters((list) => [...list, added]);
    setGuid("");
    setLabel("");
  }

  async function remove(id: string) {
    const done = (await send(`/api/profile/characters/${id}`, { method: "DELETE" })) as { result: string } | null;
    if (!done) return;
    setCharacters((list) =>
      done.result === "deleted" ? list.filter((c) => c.id !== id) : list.map((c) => (c.id === id ? { ...c, status: "removing" } : c)),
    );
  }

  const statusText = { pending: t.pending, approved: t.approved, removing: t.removing };

  return (
    <section id="characters" className="mt-10 max-w-2xl scroll-mt-20">
      <h2 className="mb-1 font-medium">{t.title}</h2>
      <p className="text-muted-foreground mb-1 text-sm">{t.lede}</p>
      <p className="text-muted-foreground mb-1 text-sm">{t.guidHint}</p>
      <p className="text-muted-foreground mb-3 text-sm">{t.removalNote}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input value={guid} onChange={(e) => setGuid(e.target.value)} placeholder={t.guid} className="w-56 font-mono" />
        <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t.label} className="w-56" />
        {/* One team needs no choosing. */}
        {teams.length > 1 ? (
          <Select value={team} onValueChange={setTeam}>
            <SelectTrigger size="sm" className="w-44" aria-label={t.team}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {teams.map((option) => (
                <SelectItem key={option.id} value={option.id}>
                  {option.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        <Button onClick={add} disabled={busy || !guid.trim() || !team}>
          {t.add}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mb-2 text-sm text-red-400">
          {error}
        </p>
      ) : null}
      {characters.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t.none}</p>
      ) : (
        <ul className="divide-y text-sm">
          {characters.map((character) => (
            <li key={character.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
              <span className="font-mono">{character.guid}</span>
              {character.label ? <span>{character.label}</span> : null}
              {teams.length > 1 ? <span className="text-muted-foreground">{character.teamName}</span> : null}
              <span className="text-muted-foreground">{statusText[character.status]}</span>
              {character.status === "removing" ? null : (
                <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => remove(character.id)}>
                  {t.remove}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
