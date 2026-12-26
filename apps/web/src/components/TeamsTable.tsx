"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import DeleteTeamDialog from "@/components/DeleteTeamDialog";
import NewLanguageFields, { type NewLanguage } from "@/components/NewLanguageFields";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUiText } from "@/components/UiTextProvider";
import { DEFAULT_GAME, GAME_LABELS, GAMES, type Game } from "@/lib/game";
import { type Lang } from "@/lib/lang";
import { send } from "@/lib/send";
import { fill } from "@/lib/site-text/format";
import type { TeamSummary } from "@/lib/teams/admin";
import type { SplitResult } from "@/lib/teams/split";
import type { UiText } from "@/lib/ui-text/en";

type Props = {
  initial: TeamSummary[];
  languages: { code: Lang; name: string }[];
};

type Person = { email: string; name: string | null; held: Map<Lang, string[]> };

function people(team: TeamSummary, label: (capability: string) => string): Person[] {
  const byUser = new Map<string, Person>();
  for (const member of team.members) {
    const person = byUser.get(member.userId) ?? { email: member.email, name: member.name, held: new Map() };
    person.held.set(member.lang, [...(person.held.get(member.lang) ?? []), label(member.capability)]);
    byUser.set(member.userId, person);
  }
  return [...byUser.values()];
}


/** Where a deletion is: its delistings, or why it stopped. */
function deletingStep(deleting: NonNullable<TeamSummary["deleting"]>, words: UiText["teams"]): string {
  if (deleting.error) return fill(words.deletingStopped, { error: deleting.error });
  if (deleting.delists === 0) return words.deleting;
  return fill(words.deletingStep, { done: deleting.delisted, all: deleting.delists });
}

// How often the page reads again while a team is being deleted.
const DELETING_POLL_MS = 10_000;

export default function TeamsTable({ initial, languages }: Props) {
  const t = useUiText();
  const words = t.teams;
  const capability = (cap: string) => t.dashboard.capabilities[cap as keyof typeof t.dashboard.capabilities];
  const router = useRouter();
  const nameOf = (lang: Lang) => languages.find((language) => language.code === lang)?.name ?? lang;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState(() => Object.fromEntries(initial.map((team) => [team.id, team.name])));
  const [ownStorage, setOwnStorage] = useState<Record<string, boolean>>({});
  const [official, setOfficial] = useState<Record<string, boolean>>({});
  const [games, setGames] = useState<Record<string, Game>>({});
  // A saved value shows only until the refresh after the save lands. That refresh read the team
  // after the save, so its value is the one to show, even one another owner saved since.
  useEffect(() => {
    setOwnStorage({});
    setOfficial({});
    setGames({});
  }, [initial]);
  const [form, setForm] = useState({ slug: "", name: "", adminEmail: "", langs: [] as Lang[], voiceActors: false, game: DEFAULT_GAME });
  const [newLanguage, setNewLanguage] = useState(false);
  const [fresh, setFresh] = useState<NewLanguage>({ code: "", name: "", native: "" });
  const [joining, setJoining] = useState<{ lang: Lang; team: TeamSummary } | null>(null);
  const [deleting, setDeleting] = useState<TeamSummary | null>(null);
  const [splitting, setSplitting] = useState<{ lang: Lang; team: TeamSummary } | null>(null);
  const [split, setSplit] = useState<SplitResult | null>(null);
  const emailOf = (userId: string) =>
    initial.flatMap((team) => team.members).find((member) => member.userId === userId)?.email ?? userId;
  const underway = initial.some((team) => team.deleting && !team.deleting.error);
  useEffect(() => {
    if (!underway) return;
    // A hidden tab reads nothing; the next poll after it shows again does.
    const timer = setInterval(() => document.hidden || router.refresh(), DELETING_POLL_MS);
    return () => clearInterval(timer);
  }, [underway, router]);

  async function run(action: () => ReturnType<typeof send>): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await action();
    setBusy(false);
    // A partial create still changed things, so the page is refreshed either way.
    if (!result.ok) setError(result.error);
    router.refresh();
    return result.ok;
  }

  const rename = (team: TeamSummary) => {
    const name = names[team.id]?.trim();
    if (!name || name === team.name) return;
    return run(() => send(`/api/teams/${team.id}`, "PATCH", { name })).then((ok) => {
      // The refreshed team carries the new name; keeping the draft would shadow later renames.
      if (ok) setNames(({ [team.id]: _done, ...rest }) => rest);
    });
  };

  function join() {
    if (!joining) return;
    const { lang, team } = joining;
    setJoining(null);
    void run(() => send(`/api/teams/${team.id}/languages`, "PUT", { lang }));
  }


  function moveVoiceActors() {
    if (!splitting) return;
    const { lang, team } = splitting;
    setSplitting(null);
    setSplit(null);
    void run(async () => {
      const result = await send(`/api/teams/${team.id}/split?lang=${lang}`, "POST");
      if (result.ok) setSplit(result.body as SplitResult);
      return result;
    });
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    await run(async () => {
      const result = await send("/api/teams", "POST", {
        slug: form.slug.trim(),
        name: form.name,
        game: newLanguage ? DEFAULT_GAME : form.game,
        ...(form.voiceActors ? { kind: "va" } : {}),
        ...(newLanguage
          ? { newLanguage: { code: fresh.code.trim(), name: fresh.name.trim(), native: fresh.native.trim() } }
          : { langs: form.langs }),
        ...(form.adminEmail.trim() ? { adminEmail: form.adminEmail.trim() } : {}),
      });
      if (result.ok) {
        setForm({ slug: "", name: "", adminEmail: "", langs: [], voiceActors: false, game: DEFAULT_GAME });
        setFresh({ code: "", name: "", native: "" });
        setNewLanguage(false);
      }
      return result;
    });
  }

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {split && (
        <div role="status" className="flex flex-col gap-1 text-sm">
          <p>
            {fill(words.movedSummary, {
              moved: split.moved.length,
              recordings: split.recordings,
              overrides: split.overrides,
              ignores: split.ignores,
            })}
          </p>
          {split.kept.length > 0 && (
            <>
              <p>{words.keptHeading}</p>
              <ul className="list-disc pl-5">
                {split.kept.map((member) => (
                  <li key={member.userId}>
                    {emailOf(member.userId)}
                    <span className="text-muted-foreground text-xs"> {member.capabilities.map(capability).join(", ")}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="text-muted-foreground border-b text-left text-xs">
            <th className="py-2 pr-3 font-normal">{words.slug}</th>
            <th className="py-2 pr-3 font-normal">{words.name}</th>
            <th className="py-2 pr-3 font-normal">{words.kind}</th>
            <th className="py-2 pr-3 font-normal" title={words.gameHint}>
              {words.game}
            </th>
            <th className="py-2 pr-3 font-normal">{words.languages}</th>
            <th className="py-2 pr-3 font-normal">{words.members}</th>
            <th className="py-2 pr-3 font-normal" title={words.ownStorageHint}>
              {words.ownStorage}
            </th>
            <th className="py-2 pr-3 font-normal" title={words.officialHint}>
              {words.official}
            </th>
            <th className="py-2 font-normal">
              <span className="sr-only">{words.delete}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {initial.map((team) => (
            <tr key={team.id} className="border-b align-top last:border-0">
              <td className="py-2 pr-3 font-mono text-xs">{team.slug}</td>
              <td className="py-2 pr-3">
                <Input
                  aria-label={fill(words.nameOf, { slug: team.slug })}
                  value={names[team.id] ?? team.name}
                  disabled={busy}
                  onChange={(event) => setNames({ ...names, [team.id]: event.target.value })}
                  onBlur={() => rename(team)}
                  onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                />
              </td>
              <td className="py-2 pr-3 text-xs">{team.kind === "va" ? words.kindVa : words.kindAi}</td>
              <td className="py-2 pr-3">
                <select
                  aria-label={fill(words.gameFor, { slug: team.slug })}
                  title={words.gameHint}
                  className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                  value={games[team.id] ?? team.game}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.value as Game;
                    void run(() => send(`/api/teams/${team.id}`, "PATCH", { game: next })).then((ok) => {
                      if (ok) setGames((current) => ({ ...current, [team.id]: next }));
                    });
                  }}
                >
                  {GAMES.map((game) => (
                    <option key={game} value={game}>
                      {GAME_LABELS[game]}
                    </option>
                  ))}
                </select>
              </td>
              <td className="py-2 pr-3">
                <ul className="flex flex-col gap-1">
                  {team.langs.map((lang) => (
                    <li key={lang} className="font-mono text-xs">
                      {lang}
                      {team.kind === "va" && (
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto px-2 py-0 font-sans text-xs"
                          aria-label={fill(words.moveVoiceActorsFor, { lang, slug: team.slug })}
                          disabled={busy}
                          onClick={() => setSplitting({ lang, team })}
                        >
                          {words.moveVoiceActors}
                        </Button>
                      )}
                    </li>
                  ))}
                  {team.langs.length === 0 && <li className="text-muted-foreground text-xs">{words.none}</li>}
                  <li>
                    <Select
                      value=""
                      disabled={busy}
                      onValueChange={(lang) => setJoining({ lang: lang as Lang, team })}
                    >
                      <SelectTrigger size="sm" className="text-xs" aria-label={fill(words.addToLanguage, { slug: team.slug })}>
                        <SelectValue placeholder={words.addTo} />
                      </SelectTrigger>
                      <SelectContent>
                        {languages
                          .filter((language) => !team.langs.includes(language.code))
                          .map((language) => (
                            <SelectItem key={language.code} value={language.code}>
                              {language.name} ({language.code})
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                  </li>
                </ul>
              </td>
              <td className="py-2 pr-3">
                <ul className="flex flex-col gap-1">
                  {people(team, capability).map((person) => (
                    <li key={person.email}>
                      <span>{person.name ?? person.email}</span>
                      <span className="text-muted-foreground text-xs">
                        {" "}
                        {[...person.held].map(([lang, caps]) => `${lang}: ${caps.join(", ")}`).join("; ")}
                      </span>
                    </li>
                  ))}
                </ul>
              </td>
              <td className="py-2 pr-3">
                <input
                  type="checkbox"
                  aria-label={fill(words.storageFor, { slug: team.slug })}
                  checked={ownStorage[team.id] ?? team.ownStorage}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.checked;
                    void run(() => send(`/api/teams/${team.id}`, "PATCH", { ownStorage: next })).then((ok) => {
                      if (ok) setOwnStorage((current) => ({ ...current, [team.id]: next }));
                    });
                  }}
                />
              </td>
              <td className="py-2 pr-3">
                <input
                  type="checkbox"
                  aria-label={fill(words.officialFor, { slug: team.slug })}
                  checked={official[team.id] ?? team.official}
                  disabled={busy}
                  onChange={(event) => {
                    const next = event.target.checked;
                    void run(() => send(`/api/teams/${team.id}`, "PATCH", { official: next })).then((ok) => {
                      if (ok) setOfficial((current) => ({ ...current, [team.id]: next }));
                    });
                  }}
                />
              </td>
              <td className="py-2 pl-3 text-right">
                {team.deleting ? (
                  <div className="flex flex-col items-end gap-1">
                    <span className={team.deleting.error ? "text-destructive text-xs" : "text-muted-foreground text-xs"}>
                      {deletingStep(team.deleting, words)}
                    </span>
                    {team.deleting.error && (
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={fill(words.retryFor, { slug: team.slug })}
                        disabled={busy}
                        onClick={() => void run(() => send(`/api/teams/${team.id}/deletion`, "POST"))}
                      >
                        {words.retry}
                      </Button>
                    )}
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={fill(words.deleteFor, { slug: team.slug })}
                    title={team.base ? words.englishCannotBeDeleted : undefined}
                    disabled={busy || team.base}
                    onClick={() => setDeleting(team)}
                  >
                    {words.delete}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <form onSubmit={create} className="flex max-w-md flex-col gap-3">
        <h2 className="text-lg font-semibold">{words.newTeam}</h2>
        <Input
          aria-label={words.slug}
          placeholder={words.slugPlaceholder}
          value={form.slug}
          onChange={(event) => setForm({ ...form, slug: event.target.value })}
        />
        <Input
          aria-label={words.name}
          placeholder={words.name}
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <select
          aria-label={words.game}
          disabled={newLanguage}
          className="border-input bg-background h-9 rounded-md border px-2 text-sm"
          value={newLanguage ? DEFAULT_GAME : form.game}
          onChange={(event) => setForm({ ...form, game: event.target.value as Game })}
        >
          {GAMES.map((game) => (
            <option key={game} value={game}>
              {GAME_LABELS[game]}
            </option>
          ))}
        </select>
        <select
          multiple
          aria-label={words.languages}
          disabled={newLanguage}
          className="border-input bg-background h-40 rounded-md border px-2 py-1 text-sm"
          value={form.langs}
          onChange={(event) =>
            setForm({ ...form, langs: [...event.target.selectedOptions].map((option) => option.value as Lang) })
          }
        >
          {languages.map((language) => (
            <option key={language.code} value={language.code}>
              {language.name} ({language.code})
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.voiceActors}
            onChange={(event) => {
              setForm({ ...form, voiceActors: event.target.checked });
              if (event.target.checked) setNewLanguage(false);
            }}
          />
          {words.voiceActorsOption}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={newLanguage}
            disabled={form.voiceActors}
            onChange={(event) => setNewLanguage(event.target.checked)}
          />
          {words.newLanguageOption}
        </label>
        {newLanguage && <NewLanguageFields value={fresh} onChange={setFresh} />}
        <Input
          aria-label={words.adminEmail}
          type="email"
          placeholder={words.adminEmailPlaceholder}
          value={form.adminEmail}
          onChange={(event) => setForm({ ...form, adminEmail: event.target.value })}
        />
        <Button type="submit" disabled={busy || !form.slug.trim() || !form.name.trim()}>
          {words.createTeam}
        </Button>
      </form>

      <DeleteTeamDialog
        team={deleting}
        nameOf={nameOf}
        onClose={() => setDeleting(null)}
        onSent={(refused) => {
          setDeleting(null);
          setError(refused);
          router.refresh();
        }}
      />

      <Dialog open={splitting !== null} onOpenChange={(open) => !open && setSplitting(null)}>
        {splitting && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{fill(words.moveVoiceActorsTitle, { team: splitting.team.name, lang: splitting.lang })}</DialogTitle>
              <DialogDescription>{fill(words.moveVoiceActorsBody, { lang: splitting.lang })}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setSplitting(null)}>
                {words.cancel}
              </Button>
              <Button onClick={moveVoiceActors}>{words.move}</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={joining !== null} onOpenChange={(open) => !open && setJoining(null)}>
        {joining && (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{fill(words.addToTitle, { team: joining.team.name, lang: joining.lang })}</DialogTitle>
              <DialogDescription>
                {fill(words.addToBody, { lang: joining.lang })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setJoining(null)}>
                {words.cancel}
              </Button>
              <Button onClick={join}>{words.add}</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
