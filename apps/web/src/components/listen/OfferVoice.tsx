"use client";

import { Check, ChevronRight, Copy, Loader2, LogIn, Plus, Send, X } from "lucide-react";
import { useId, useState } from "react";

import Link from "@/components/LocaleLink";
import { Checkbox } from "@/components/ui/checkbox";
import { useUiText } from "@/components/UiTextProvider";
import { send } from "@/components/voice-design/context";
import { withLang, type Lang } from "@/lib/lang";
import { zipEntries } from "@/lib/pack-import/pack";
import { fill } from "@/lib/site-text/format";
import { matchOffers, MAX_OFFER_BYTES, MAX_OFFER_PROMPT, offerLink, type Refusal } from "@/lib/voice-offers/rules";

type Mode = "one" | "many";

type Row = {
  slot: string;
  file: string;
  read: () => Promise<Blob>;
  link: string;
  prompt: string;
  state: "ready" | "sending" | "sent";
  error: string | null;
};

const row = (slot: string, file: string, read: Row["read"]): Row => ({ slot, file, read, link: "", prompt: "", state: "ready", error: null });

/** A player's own voices, sent to the language's maintainers. Nothing sent here is played on the page. */
export default function OfferVoice({ lang, voices, signedIn }: { lang: Lang; voices: string[]; signedIn: boolean }) {
  const t = useUiText().listen.offer;
  const id = useId();
  const [mode, setMode] = useState<Mode>("one");
  const [rows, setRows] = useState<Row[]>([]);
  const [slot, setSlot] = useState("");
  // A file field cannot be emptied from outside, only made anew.
  const [fileField, setFileField] = useState(0);
  const [refused, setRefused] = useState<{ path: string; reason: Refusal }[]>([]);
  const [original, setOriginal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const reason: Record<Refusal, string> = {
    format: t.refusedFormat,
    unmatched: t.refusedUnmatched,
    duplicate: t.refusedDuplicate,
    size: fill(t.refusedSize, { mb: MAX_OFFER_BYTES / 1024 / 1024 }),
  };

  function take(next: Row[], left: typeof refused = [], problem: string | null = null) {
    setRows(next);
    setRefused(left);
    setError(problem);
  }

  function chooseMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    take([]);
  }

  /** The file already chosen moves to the new voice; a refused one is cleared with its error. */
  function chooseSlot(next: string) {
    setSlot(next);
    if (next && rows.length > 0) return setRows(rows.map((row) => ({ ...row, slot: next, error: null })));
    take([]);
    setFileField((n) => n + 1);
  }

  function chooseFile(file: File | undefined) {
    if (!file) return;
    // The voice is chosen by hand here, so only the file itself can be wrong.
    const { refused } = matchOffers([{ path: file.name, size: file.size }], [file.name.replace(/\.[^.]*$/, "").trim()]);
    if (refused[0]) take([], [], reason[refused[0].reason]);
    else take([row(slot, file.name, async () => file)]);
  }

  async function chooseZip(file: File | undefined) {
    if (!file) return;
    try {
      const { matched, refused } = matchOffers(await zipEntries(file), voices);
      take(
        matched.map(({ slot, file }) => row(slot, file.path, async () => new Blob([new Uint8Array(await file.read())], { type: "audio/mpeg" }))),
        refused,
        matched.length === 0 ? t.zipNothing : null,
      );
    } catch {
      take([], [], t.zipUnreadable);
    }
  }

  const change = (slot: string, part: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.slot === slot ? { ...row, ...part } : row)));

  async function sendAll() {
    const waiting = rows.filter((row) => row.state !== "sent");
    setProgress({ done: 0, total: waiting.length });
    // One at a time: the server measures and archives each, and one refused leaves the rest to go.
    for (const [index, row] of waiting.entries()) {
      if (row.link.trim() && !offerLink(row.link)) {
        change(row.slot, { error: t.badLink });
      } else {
        change(row.slot, { state: "sending", error: null });
        try {
          const body = new FormData();
          body.append("voice", row.slot);
          body.append("audio", await row.read(), `${row.slot}.mp3`);
          body.append("link", row.link);
          body.append("prompt", row.prompt);
          body.append("original", "yes");
          await send(withLang({ lang, team: null }, "/api/voices/offers"), { body });
          change(row.slot, { state: "sent" });
        } catch (caught) {
          change(row.slot, { state: "ready", error: caught instanceof Error ? caught.message : String(caught) });
        }
      }
      setProgress({ done: index + 1, total: waiting.length });
    }
    setProgress(null);
  }

  function another() {
    take([]);
    setSlot("");
    // The next voice needs its own word that it is original.
    setOriginal(false);
  }

  async function copyNames() {
    try {
      await navigator.clipboard.writeText(voices.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard off https; the names are listed below the button to copy by hand.
      setError(t.copyFailed);
    }
  }

  const busy = progress !== null;
  const done = rows.length > 0 && rows.every((row) => row.state === "sent");

  const details = (row: Row) =>
    row.state === "sent" ? (
      <p className="ls-offer-sent">
        <Check size={14} aria-hidden="true" />
        {t.sent}
      </p>
    ) : (
      <>
        <span className="ls-offer-label" aria-hidden="true">
          {t.link}
        </span>
        <input
          type="url"
          className="ls-note"
          value={row.link}
          aria-label={`${t.link}: ${row.slot}`}
          disabled={busy}
          onChange={(event) => change(row.slot, { link: event.target.value })}
        />
        <span className="ls-offer-label" aria-hidden="true">
          {t.prompt}
        </span>
        <textarea
          className="ls-note"
          rows={2}
          maxLength={MAX_OFFER_PROMPT}
          value={row.prompt}
          aria-label={`${t.prompt}: ${row.slot}`}
          disabled={busy}
          onChange={(event) => change(row.slot, { prompt: event.target.value })}
        />
      </>
    );

  const problem = (row: Row) =>
    row.error ? (
      <p className="ls-error" role="alert">
        {row.error}
      </p>
    ) : null;

  const leftOut =
    refused.length > 0 ? (
      <div>
        <p>{t.refusedTitle}</p>
        <ul className="ls-offer-refused">
          {refused.map(({ path, reason: why }) => (
            <li key={path}>
              <X size={13} aria-hidden="true" />
              <span>
                <code>{path}</code>: {reason[why]}
              </span>
            </li>
          ))}
        </ul>
      </div>
    ) : null;

  if (!signedIn) {
    return (
      <Link href="/login?next=/listen/offer" className="bs-btn bs-btn-primary ls-offer-cta">
        <LogIn size={16} aria-hidden="true" />
        {t.signIn}
      </Link>
    );
  }

  if (done) {
    return (
      <div className="ls-offer-form">
        <div id={`${id}-done`}>
          <h2 className="ls-offer-done">{t.allSent}</h2>
          <ul className="ls-offer-voices">
            {rows.map(({ slot }) => (
              <li key={slot} className="ls-offer-sent">
                <Check size={14} aria-hidden="true" />
                {slot}
              </li>
            ))}
          </ul>
        </div>
        {leftOut}
        {/* The Send button is gone, so focus lands here and a screen reader reads what was sent. */}
        <button type="button" className="bs-btn bs-btn-primary" autoFocus aria-describedby={`${id}-done`} onClick={another}>
          <Plus size={14} aria-hidden="true" />
          {t.another}
        </button>
      </div>
    );
  }

  return (
    <div className="ls-offer-form">
      <div className="bs-chips" role="group" aria-label={t.title}>
        {(["one", "many"] as const).map((value) => (
          <button key={value} type="button" className="bs-chip" aria-pressed={mode === value} disabled={busy} onClick={() => chooseMode(value)}>
            {value === "one" ? t.one : t.many}
          </button>
        ))}
      </div>

      {mode === "one" ? (
        <div className="ls-offer-fields">
          <label htmlFor={`${id}-voice`}>{t.voice}</label>
          <select
            id={`${id}-voice`}
            className="ls-note"
            value={slot}
            disabled={busy}
            onChange={(event) => chooseSlot(event.target.value)}
          >
            <option value="">{t.chooseVoice}</option>
            {voices.map((voice) => (
              <option key={voice} value={voice}>
                {voice}
              </option>
            ))}
          </select>
          <label htmlFor={`${id}-file`}>{t.file}</label>
          <input
            key={fileField}
            id={`${id}-file`}
            type="file"
            accept=".mp3,audio/mpeg"
            disabled={busy || !slot}
            onChange={(event) => chooseFile(event.target.files?.[0])}
          />
        </div>
      ) : (
        <>
          <p>{t.zipHelp}</p>
          <div className="ls-offer-actions">
            <button type="button" className="bs-btn" onClick={() => void copyNames()}>
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
              {copied ? t.copied : t.copyNames}
            </button>
            <details className="ls-offer-names">
              <summary>
                <ChevronRight className="vd-chevron" size={14} aria-hidden="true" />
                {t.showNames} ({voices.length})
              </summary>
              <pre tabIndex={0} role="region" aria-label={t.showNames}>
                {voices.join("\n")}
              </pre>
            </details>
          </div>
          <div className="ls-offer-fields">
            <label htmlFor={`${id}-zip`}>{t.zip}</label>
            <input
              id={`${id}-zip`}
              type="file"
              accept=".zip,application/zip"
              disabled={busy}
              onChange={(event) => void chooseZip(event.target.files?.[0])}
            />
          </div>
        </>
      )}

      {error ? (
        <p className="ls-error" role="alert">
          {error}
        </p>
      ) : null}

      {leftOut}

      {rows.length > 0 ? (
        <>
          <p className="vd-muted">{t.linkHelp}</p>
          <ul className="ls-offer-rows">
            {rows.map((row) => (
              <li key={row.slot} className="ls-offer-row">
                <div>
                  <strong>{row.slot}</strong>
                  <p className="vd-muted">{row.file}</p>
                </div>
                <div className="ls-offer-details">
                  {details(row)}
                  {problem(row)}
                </div>
              </li>
            ))}
          </ul>
          <label className="ls-follow-check">
            <Checkbox checked={original} disabled={busy} onCheckedChange={(on) => setOriginal(on === true)} />
            <span>{t.original}</span>
          </label>
          <p className="vd-muted">{t.privacy}</p>
          <button type="button" className="bs-btn bs-btn-primary" disabled={busy || !original} onClick={() => void sendAll()}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
            {progress ? fill(t.sending, progress) : t.send}
          </button>
        </>
      ) : null}
    </div>
  );
}
