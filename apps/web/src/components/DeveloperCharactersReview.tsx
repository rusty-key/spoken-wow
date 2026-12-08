"use client";

import { useState } from "react";

import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { Button } from "@/components/ui/button";
import type { DeveloperCharacter } from "@/lib/developer-characters/store";
import { withLang } from "@/lib/lang";
import { send } from "@/lib/send";
import { fill } from "@/lib/site-text/format";

/**
 * The release page's developer characters: what a team admin approves before releasing, and what
 * ships now, which they may remove unasked (a member who left cannot ask).
 */
export default function DeveloperCharactersReview({ initial }: { initial: DeveloperCharacter[] }) {
  const t = useUiText().releases.characters;
  const place = usePlace();
  const [waiting, setWaiting] = useState(() => initial.filter((c) => c.status !== "approved"));
  const [shipping, setShipping] = useState(() => initial.filter((c) => c.status === "approved"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sent(id: string, method: "POST" | "DELETE", body?: unknown): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await send(withLang(place, `/api/releases/characters/${id}`), method, body);
    setBusy(false);
    if (!result.ok) setError(result.error);
    return result.ok;
  }

  async function decide(character: DeveloperCharacter, approve: boolean) {
    if (!(await sent(character.id, "POST", { approve }))) return;
    setWaiting((list) => list.filter((c) => c.id !== character.id));
    // An approved addition and a rejected removal both ship from now on.
    if ((character.status === "pending") === approve) setShipping((list) => [...list, { ...character, status: "approved" }]);
  }

  async function drop(id: string) {
    if (await sent(id, "DELETE")) setShipping((list) => list.filter((c) => c.id !== id));
  }

  if (waiting.length === 0 && shipping.length === 0) return null;
  return (
    <section className="mb-8 max-w-3xl">
      <h2 className="mb-1 font-medium">{t.title}</h2>
      <p className="text-muted-foreground mb-1 text-sm">{t.lede}</p>
      <p className="text-muted-foreground mb-3 text-sm">{t.removalNote}</p>
      {error ? (
        <p role="alert" className="mb-2 text-sm text-red-400">
          {error}
        </p>
      ) : null}
      <ul className="divide-y text-sm">
        {waiting.map((character) => (
          <li key={character.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <span className="w-16 font-medium">{character.status === "removing" ? t.remove : t.add}</span>
            <span className="font-mono">{character.guid}</span>
            {character.label ? <span>{character.label}</span> : null}
            <span className="text-muted-foreground">{fill(t.by, { email: character.email })}</span>
            <span className="ml-auto flex gap-2">
              <Button size="sm" disabled={busy} onClick={() => decide(character, true)}>
                {t.approve}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(character, false)}>
                {t.reject}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {shipping.length > 0 ? (
        <>
          <h3 className="text-muted-foreground mt-4 mb-1 text-sm">{t.shipping}</h3>
          <ul className="divide-y text-sm">
            {shipping.map((character) => (
              <li key={character.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span className="font-mono">{character.guid}</span>
                {character.label ? <span>{character.label}</span> : null}
                <span className="text-muted-foreground">{character.email}</span>
                <Button size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => drop(character.id)}>
                  {t.remove}
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
