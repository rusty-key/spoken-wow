"use client";

import { AudioLines, Check, Loader2, Pencil, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { bareDirection } from "@/lib/generation/narration";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";
import { directionParts, sameWords } from "@/lib/voice-design/directions-text";
import type { Design, DirectedTake, DirectionNote, DirectionTarget, Directions } from "@/lib/voice-design/types";

import ErrorText from "./ErrorText";
import { errorText, useActivity } from "./activity";
import { send, useWorkbenchPlace } from "./context";
import { keepStored, readStored, session } from "./stored";

/** The line with its tags drawn apart from its words; a tag Gemini explained says what it heard. */
function Score({ text, notes = [] }: { text: string; notes?: readonly DirectionNote[] }) {
  return (
    <p className="vd-score">
      {directionParts(text).map((part, index) => {
        if ("words" in part) return <span key={index}>{part.words}</span>;
        const note = notes.find((n) => n.tag.toLowerCase() === part.tag.toLowerCase());
        return (
          <span
            key={index}
            className={cn("vd-cue", note && "vd-tip")}
            data-tip={note ? `${note.words ? `“${note.words}”: ` : ""}${note.heard}` : undefined}
            tabIndex={note ? 0 : undefined}
          >
            {bareDirection(part.tag)}
          </span>
        );
      })}
    </p>
  );
}

type Draft = { for: string; text: string; notes: DirectionNote[] };

/**
 * Stage directions for one line of a version: Gemini writes the line again with audio tags from
 * how `original` says it, the designer edits them, and the holder voices it beside the plain take.
 */
export default function DirectionsPanel({
  design,
  target,
  base,
  directed,
  original,
  take,
  gemini,
  voices,
  cost,
  disabled,
  onVoiced,
  onClose,
}: {
  design: Design;
  target: DirectionTarget;
  /** The version's take of the line, whose words the directions keep. */
  base: string;
  directed: DirectedTake | undefined;
  /** What the original is called on the page: the game clip, the live take or a picked take. */
  original: string;
  /** The picked take to write from, for a sample line; null for its live take. */
  take: number | null;
  gemini: boolean;
  /** The holder with an ElevenLabs key: the only one who can voice the line. */
  voices: boolean;
  cost: (text: string) => string;
  disabled: boolean;
  onVoiced: (design: Design) => void;
  onClose: () => void;
}) {
  const t = useUiText().voiceDesign;
  const place = useWorkbenchPlace();
  const { track } = useActivity();
  // Gemini's answer costs, so a reload keeps it, but only for the original and take it was written for.
  const key = `spoken.voiceDesign.directions.${design.id}.${target}`;
  const draftFor = `${take ?? "live"}|${base}`;
  // Mounted only on a press, never on the server, so storage can be read as it opens.
  const [draft, setDraft] = useState<Draft | null>(() => {
    const kept = readStored(session, key) as Partial<Draft> | null;
    if (kept?.for === draftFor && typeof kept.text === "string") return { for: draftFor, text: kept.text, notes: kept.notes ?? [] };
    return directed ? { for: draftFor, text: directed.text, notes: [] } : null;
  });
  const [editing, setEditing] = useState(false);
  const [working, setWorking] = useState<"write" | "voice" | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    keepStored(session, key, draft && draft.text !== directed?.text ? draft : null);
  }, [key, draft, directed?.text]);

  const text = draft?.text.trim() ?? "";
  const wordsKept = !draft || sameWords(text, base);
  const voicedAlready = directed?.text === text;
  const busy = disabled || working !== null;

  async function run(what: "write" | "voice", work: () => Promise<void>) {
    setWorking(what);
    setError(null);
    try {
      await track({ label: what === "write" ? t.directionsWrite : fill(t.directionsVoice, { v: `v${design.version}` }), slots: [design.slot] }, work);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setWorking(null);
    }
  }

  const write = () =>
    run("write", async () => {
      const { directions } = await send<{ directions: Directions }>(withLang(place, `/api/voices/design/${design.id}/directions`), {
        body: { target, ...(take === null ? {} : { take }) },
      });
      setDraft({ for: draftFor, text: directions.directed, notes: directions.notes });
      setEditing(false);
    });

  const voice = () =>
    run("voice", async () => {
      const { design: voiced } = await send<{ design: Design }>(withLang(place, `/api/voices/design/${design.id}/directions`), {
        method: "PUT",
        body: { target, text },
      });
      onVoiced(voiced);
    });

  const WriteIcon = working === "write" ? Loader2 : draft ? RefreshCw : Sparkles;

  return (
    <section className="vd-directions" aria-label={t.directionsLabel}>
      <header className="vd-directions-head">
        <p className="bs-label">{t.directionsLabel}</p>
        <span className="vd-muted">{fill(t.directionsFrom, { original })}</span>
        <button type="button" className="vd-directions-close" aria-label={t.directionsClose} title={t.directionsClose} onClick={onClose}>
          <X size={14} aria-hidden="true" />
        </button>
      </header>

      {!draft ? (
        <p className="vd-directions-lede">{t.directionsLede}</p>
      ) : editing ? (
        <>
          <textarea
            className="bs-textarea vd-input vd-directions-edit"
            rows={3}
            value={draft.text}
            aria-label={t.directionsEditLabel}
            aria-invalid={!wordsKept}
            aria-describedby={`${key}-hint`}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })}
          />
          <p id={`${key}-hint`} className="vd-hint" data-bad={wordsKept ? undefined : ""}>
            {wordsKept ? t.directionsEditHint : t.directionsWordsChanged}
          </p>
        </>
      ) : (
        <>
          <Score text={draft.text} notes={draft.notes} />
          {draft.notes.length > 0 ? (
            <ul className="vd-directions-notes">
              {draft.notes.map((note, index) => (
                <li key={index}>
                  <span className="vd-cue">{bareDirection(note.tag)}</span>
                  {note.words ? <span className="vd-directions-words">“{note.words}”</span> : null}
                  <span>{note.heard}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}

      {error ? <ErrorText message={error} /> : null}

      <div className="vd-directions-actions">
        <button
          type="button"
          className="bs-btn"
          title={gemini ? fill(t.directionsWriteTitle, { original }) : t.directionsNoGemini}
          disabled={busy || !gemini}
          onClick={() => void write()}
        >
          <WriteIcon size={14} className={working === "write" ? "animate-spin" : undefined} aria-hidden="true" />
          {draft ? t.directionsWriteAgain : t.directionsWrite}
        </button>
        {draft ? (
          <button type="button" className="bs-btn" aria-pressed={editing} disabled={busy} onClick={() => setEditing((on) => !on)}>
            {editing ? <Check size={14} aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />}
            {editing ? t.directionsDoneEditing : t.directionsEdit}
          </button>
        ) : null}
        {draft && voices ? (
          <span className="vd-directions-voice">
            <button
              type="button"
              className="bs-btn"
              title={voicedAlready ? t.directionsVoicedTitle : undefined}
              disabled={busy || !wordsKept || !text}
              onClick={() => void voice()}
            >
              {working === "voice" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />}
              {fill(directed ? t.directionsVoiceAgain : t.directionsVoice, { v: `v${design.version}` })}
            </button>
            <span className="vd-cost">{cost(text)}</span>
          </span>
        ) : draft ? (
          <span className="vd-muted">{fill(t.holderOnly, { who: design.holderName ?? t.someone })}</span>
        ) : null}
      </div>
    </section>
  );
}
