"use client";

/**
 * Sending the game's text cache: the BroadcastText rows in Cache/ADB/<locale>/DBCache.bin.
 *
 * Read in the browser (lib/broadcast/cache.ts); only the rows are sent. Several files at once,
 * or the whole folder, because each file holds only the texts of a session or two: the client
 * keeps a DBCache.bin<n>.tmp per session beside the main file.
 *
 * The language is asked for and starts unpicked: nothing in the file says which it is, only the
 * folder it came from, and a prefilled one gets sent without a look. Each file's words are then
 * checked against the pick, one file at a time, because a dropped ADB folder holds every
 * language the client has run in. One plainly in another language is held back; one with too
 * little text to be sure of is asked about.
 */
import Link from "@/components/LocaleLink";
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { useFileDrop } from "@/components/useFileDrop";
import { useSignInHref } from "@/components/useSignInHref";
import type { RecordedTexts } from "@/lib/broadcast/store";
import { languageName, otherLanguage, type OtherLanguage } from "@/lib/broadcast/language";
import { parseBroadcastCache, type CachedBroadcastText } from "@/lib/broadcast/cache";
import { sendFailureMessage } from "@/lib/contributions/send-failure";
import { fill } from "@/lib/site-text/format";
import { useUiText } from "@/components/UiTextProvider";
import { DEFAULT_GAME, GAME_LABELS, GAMES, type Game } from "@/lib/game";
import { BUILTIN, elevenLabsCode, type Lang } from "@/lib/lang";

const CLIENT_LOCALES = BUILTIN.filter((locale) => locale.client);

type CacheFile = { name: string; build: number; texts: CachedBroadcastText[] };

/** The files read, and every text they hold, grouped by the client build that sent it. */
type Loaded = { files: CacheFile[]; texts: number; byBuild: Map<number, CachedBroadcastText[]> };

/**
 * One copy of each text, from the newest build that has it: DBCache.bin and its .tmp siblings
 * overlap, and the newest build's text is the one the server keeps anyway.
 */
function merge(files: CacheFile[]): Loaded {
  const newest = new Map<number, { build: number; text: CachedBroadcastText }>();
  for (const { build, texts } of files) {
    for (const text of texts) {
      const seen = newest.get(text.id);
      if (!seen || build >= seen.build) newest.set(text.id, { build, text });
    }
  }
  const byBuild = new Map<number, CachedBroadcastText[]>();
  for (const { build, text } of newest.values()) byBuild.set(build, [...(byBuild.get(build) ?? []), text]);
  return { files, texts: newest.size, byBuild };
}

/**
 * The files whose words are not in `lang`. Each build's rows are checked together as well, since
 * the server reads them that way: files too short to be sure of alone can be refused as one, and
 * by then the builds before them are already stored.
 */
function inOtherLanguages(lang: Lang, { files, byBuild }: Loaded): { name: string; other: OtherLanguage }[] {
  const found = files.map(({ name, build, texts }) => ({ name, build, other: otherLanguage(lang, texts) }));
  for (const [build, texts] of byBuild) {
    const together = otherLanguage(lang, texts);
    if (!together?.sure) continue;
    const sameBuild = found.filter((file) => file.build === build);
    const suspects = sameBuild.filter((file) => file.other);
    for (const file of suspects.length > 0 ? suspects : sameBuild) {
      file.other = { language: file.other?.language ?? together.language, sure: true };
    }
  }
  return found.flatMap(({ name, other }) => (other ? [{ name, other }] : []));
}

export default function UploadBroadcastCache({ signedIn, reader }: { signedIn: boolean; reader: Lang }) {
  const t = useUiText().contribute;
  const loginHref = useSignInHref();
  const [locale, setLocale] = useState<Lang | "">("");
  const [game, setGame] = useState<Game>(DEFAULT_GAME);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<RecordedTexts | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const drop = useFileDrop((files) => void read(files));
  const foreign = useMemo(
    () =>
      (locale && loaded ? inOtherLanguages(locale, loaded) : []).map(({ name, other }) => ({
        label: `${name} (${languageName(other.language, reader)})`,
        sure: other.sure,
      })),
    [locale, loaded, reader],
  );
  const refused = foreign.some((file) => file.sure);
  const doubted = foreign.length > 0 && !refused;

  if (!signedIn) {
    return (
      <p className="text-sm">
        <Link href={loginHref} className="underline">
          Sign in
        </Link>{" "}
        to send a cache.
      </p>
    );
  }

  async function read(files: File[]) {
    setError(null);
    setSent(null);
    // A dropped folder brings the client's other cache files too; only these hold text.
    const picked = files.filter((file) => file.name.startsWith("DBCache.bin"));
    if (picked.length === 0) {
      setLoaded(null);
      setError(t.noCacheFiles);
      return;
    }
    const parsed = await Promise.all(
      picked.map(async (file) => {
        try {
          return { name: file.name, ...parseBroadcastCache(await file.arrayBuffer()) };
        } catch {
          return null;
        }
      }),
    );
    const next = merge(parsed.filter((cache) => cache !== null));
    setLoaded(next.texts > 0 ? next : null);
    if (next.texts === 0) setError(t.cacheEmpty);
  }

  async function send() {
    if (!loaded || !locale || refused) return;
    setBusy(true);
    setError(null);
    const total: RecordedTexts = { texts: 0, added: 0, changed: 0 };
    // One request per client build: the build decides whose text wins on the server.
    for (const [build, texts] of loaded.byBuild) {
      const response = await fetch("/api/broadcast-text", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lang: locale, game, build, texts }),
      }).catch(() => null);
      const body = await response?.json().catch(() => null);
      if (!response?.ok) {
        setError(body?.error ?? sendFailureMessage(response?.status ?? null));
        setBusy(false);
        return;
      }
      total.texts += body.texts;
      total.added += body.added;
      total.changed += body.changed;
    }
    setBusy(false);
    setLoaded(null);
    setSent(total);
  }

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <label className="flex items-center gap-2 text-sm">
        {t.game}
        <select
          value={game}
          onChange={(event) => setGame(event.target.value as Game)}
          className="bg-background rounded border px-2 py-1"
        >
          {GAMES.map((option) => (
            <option key={option} value={option}>
              {GAME_LABELS[option]}
            </option>
          ))}
        </select>
      </label>

      <label className="flex items-center gap-2 text-sm">
        {t.gameLanguage}
        <select
          value={locale}
          onChange={(event) => {
            setLocale(event.target.value as Lang);
            setError(null);
          }}
          className="bg-background rounded border px-2 py-1"
        >
          <option value="" disabled>
            {t.pickGameLanguage}
          </option>
          {CLIENT_LOCALES.map((option) => (
            <option key={option.code} value={option.code}>
              {option.name} ({option.code})
            </option>
          ))}
        </select>
      </label>

      <div
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            input.current?.click();
          }
        }}
        {...drop.handlers}
        className={
          "flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-6 py-8 text-center text-sm transition-colors outline-none focus-visible:ring-3 " +
          (drop.over ? "border-primary-ink bg-muted" : "border-muted-foreground/40 hover:border-muted-foreground hover:bg-muted/50")
        }
      >
        <strong>
          {loaded ? fill(t.cacheCounts, { files: loaded.files.length.toLocaleString(), texts: loaded.texts.toLocaleString() }) : t.dropCache}
        </strong>
        <span className="text-muted-foreground">{t.orClickThem}</span>
        <input
          ref={input}
          type="file"
          multiple
          onChange={(event) => void read([...(event.target.files ?? [])])}
          className="hidden"
        />
      </div>

      {error || foreign.length > 0 ? (
        <p role="alert" className={"text-sm " + (error || refused ? "text-red-400" : "text-amber-400")}>
          {error ??
            fill(refused ? t.cacheOtherLanguage : t.cacheDoubtfulLanguage, {
              lang: languageName(elevenLabsCode(locale), reader),
              files: foreign.map((file) => file.label).join(", "),
            })}
        </p>
      ) : null}

      {sent ? (
        <p role="status" className="rounded border p-4 text-sm">
          {fill(t.cacheSent, { texts: sent.texts.toLocaleString(), added: sent.added.toLocaleString(), changed: sent.changed.toLocaleString() })}
        </p>
      ) : null}

      {loaded ? (
        <div>
          <Button onClick={() => void send()} disabled={busy || !locale || refused}>
            {busy
              ? t.sending
              : !locale
                ? t.pickGameLanguage
                : doubted
                  ? t.sendAnyway
                  : fill(t.sendAs, { texts: loaded.texts.toLocaleString(), lang: locale })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
