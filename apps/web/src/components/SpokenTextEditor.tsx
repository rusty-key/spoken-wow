"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { usePlace } from "@/components/LangProvider";
import SearchSelect from "@/components/SearchSelect";
import { useUiText } from "@/components/UiTextProvider";
import { voiceMarkers } from "@/lib/generation/narration";
import { markerVoices } from "@/lib/quests/override-client";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

type Props = { id: string; value: string; onChange: (text: string) => void };
type Marker = ReturnType<typeof voiceMarkers>[number];

// Shared, because a marker is clickable only while both layers wrap at the same places.
const LAYER = "[grid-area:1/1] min-w-0 px-3 py-2 text-sm whitespace-pre-wrap wrap-break-word";

/**
 * The words shown are a layer over a textarea whose own are transparent, so typing, undo and input
 * methods stay the browser's while a voice marker can be lit and clicked.
 */
export default function SpokenTextEditor({ id, value, onChange }: Props) {
  const t = useUiText().catalogue.dialogs.override;
  const place = usePlace();
  const box = useRef<HTMLTextAreaElement>(null);
  const picked = useRef<{ marker: Marker; voice: string } | null>(null);
  const [voices, setVoices] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);

  const markers = voiceMarkers(value);
  const marked = markers.length > 0;

  useEffect(() => {
    if (!marked) return;
    let open = true;
    void markerVoices(place).then((names) => {
      if (!open) return;
      setVoices(names);
      setFailed(names === null);
    });
    return () => {
      open = false;
    };
  }, [marked, place]);

  /** Once the list has closed: until then it holds the focus that the insertion needs. */
  function replacePicked(event: Event) {
    const choice = picked.current;
    picked.current = null;
    if (!choice || !box.current) return;
    event.preventDefault();
    const { marker, voice } = choice;
    box.current.focus();
    box.current.setSelectionRange(marker.start + 1, marker.end - 1);
    // Setting the value instead would empty the browser's undo history.
    if (document.execCommand?.("insertText", false, voice)) return;
    onChange(`${value.slice(0, marker.start)}_${voice}_${value.slice(marker.end)}`);
  }

  const unknown = voices ? [...new Set(markers.map(({ voice }) => voice))].filter((voice) => !voices.includes(voice)) : [];

  const shown: ReactNode[] = [];
  let at = 0;
  markers.forEach((marker, index) => {
    const { start, end, voice } = marker;
    const label = fill(t.changeVoice, { voice });
    const mark = (
      <span
        className={cn(
          "rounded-sm box-decoration-clone",
          unknown.includes(voice)
            ? "bg-destructive/15 text-destructive"
            : "bg-primary/20 text-primary-ink",
          voices &&
            "focus-visible:ring-ring pointer-events-auto cursor-pointer outline-none focus-visible:ring-2",
          voices &&
            (unknown.includes(voice)
              ? "hover:bg-destructive/30 aria-expanded:bg-destructive/30"
              : "hover:bg-primary/40 aria-expanded:bg-primary/40"),
        )}
        {...(voices && {
          role: "button",
          tabIndex: 0,
          title: label,
          "aria-label": label,
          onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            event.currentTarget.click();
          },
        })}
      >
        {value.slice(start, end)}
      </span>
    );
    shown.push(
      <span key={`text-${index}`} aria-hidden>
        {value.slice(at, start)}
      </span>,
      voices ? (
        <SearchSelect
          key={`marker-${index}`}
          value={voice}
          options={voices}
          placeholder={voice}
          trigger={mark}
          modal
          onCloseAutoFocus={replacePicked}
          onChange={(next) => {
            if (next) picked.current = { marker, voice: next };
          }}
        />
      ) : (
        <span key={`marker-${index}`} aria-hidden>
          {mark}
        </span>
      ),
    );
    at = end;
  });

  return (
    <>
      <div className="border-input has-[textarea:focus-visible]:ring-ring/50 max-h-[50vh] overflow-y-auto rounded-md border has-[textarea:focus-visible]:ring-[3px]">
        <div className="grid">
          <textarea
            ref={box}
            id={id}
            autoFocus
            rows={6}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className={cn(
              LAYER,
              "caret-foreground h-full w-full resize-none overflow-hidden bg-transparent text-transparent outline-none selection:text-transparent",
            )}
          />
          <div className={cn(LAYER, "pointer-events-none")}>
            {shown}
            {/* The zero-width space gives a trailing line break the line the textarea shows. */}
            <span aria-hidden>{`${value.slice(at)}\u200b`}</span>
          </div>
        </div>
      </div>
      {unknown.map((voice) => (
        <p key={voice} className="text-destructive text-xs">
          {fill(t.unknownVoice, { voice })}
        </p>
      ))}
      {failed && marked && (
        <p role="alert" className="text-destructive text-xs">
          {t.voicesFailed}
        </p>
      )}
    </>
  );
}
