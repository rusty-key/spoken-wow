"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import NewLanguageFields, { type NewLanguage } from "@/components/NewLanguageFields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useUiText } from "@/components/UiTextProvider";
import { DEFAULT_GAME, GAME_LABELS, GAMES, type Game } from "@/lib/game";
import { send } from "@/lib/send";

const NEW = "__new__";

type Props = { languages: { code: string; name: string }[] };

export default function TeamRequestForm({ languages }: Props) {
  const t = useUiText().teams;
  const router = useRouter();
  const [choice, setChoice] = useState("");
  const [fresh, setFresh] = useState<NewLanguage>({ code: "", name: "", native: "" });
  const [teamName, setTeamName] = useState("");
  const [note, setNote] = useState("");
  const [game, setGame] = useState<Game>(DEFAULT_GAME);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!choice) return setError(t.chooseLanguageFirst);
    setBusy(true);
    setError(null);
    const isNew = choice === NEW;
    const result = await send("/api/team-requests", "POST", {
      lang: isNew ? fresh.code.trim() : choice,
      ...(isNew ? { language: { name: fresh.name.trim(), native: fresh.native.trim() } } : {}),
      teamName: teamName.trim(),
      game: isNew ? DEFAULT_GAME : game,
      ...(note.trim() ? { note: note.trim() } : {}),
    });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    setChoice("");
    setFresh({ code: "", name: "", native: "" });
    setTeamName("");
    setNote("");
    setGame(DEFAULT_GAME);
    router.refresh();
  }

  return (
    <form onSubmit={submit} className="flex max-w-md flex-col gap-3">
      <h2 className="text-lg font-semibold">{t.requestTitle}</h2>
      <select
        aria-label={t.language}
        className="border-input bg-background h-9 rounded-md border px-2 text-sm"
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
      >
        <option value="">{t.chooseLanguage}</option>
        {languages.map((language) => (
          <option key={language.code} value={language.code}>
            {language.name} ({language.code})
          </option>
        ))}
        <option value={NEW}>{t.newLanguageOption}</option>
      </select>
      {choice !== NEW && (
        <select
          aria-label={t.game}
          className="border-input bg-background h-9 rounded-md border px-2 text-sm"
          value={game}
          onChange={(event) => setGame(event.target.value as Game)}
        >
          {GAMES.map((game) => (
            <option key={game} value={game}>
              {GAME_LABELS[game]}
            </option>
          ))}
        </select>
      )}
      {choice === NEW && <NewLanguageFields value={fresh} onChange={setFresh} />}
      <Input
        aria-label={t.teamName}
        placeholder={t.teamName}
        required
        maxLength={60}
        value={teamName}
        onChange={(event) => setTeamName(event.target.value)}
      />
      <textarea
        aria-label={t.note}
        placeholder={t.notePlaceholder}
        maxLength={1000}
        className="border-input bg-background min-h-20 rounded-md border px-3 py-2 text-sm"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button type="submit" disabled={busy} className="self-start">
        {t.sendRequest}
      </Button>
    </form>
  );
}
