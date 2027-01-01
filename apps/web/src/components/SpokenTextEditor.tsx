"use client";

import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { usePlace } from "@/components/LangProvider";
import SearchSelect from "@/components/SearchSelect";
import { useUiText } from "@/components/UiTextProvider";
import { voiceMarkers } from "@/lib/generation/narration";
import { markerVoices } from "@/lib/quests/override-client";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

type Props = { id: string; value: string; onChange: (text: string) => void };
type Range = { start: number; end: number };

/** Whether the `__` at `start` is where a marker would be read, which inside a stage direction it is not. */
function asksForVoice(text: string, start: number): boolean {
  if (text.slice(start, start + 2) !== "__") return false;
  return voiceMarkers(`${text.slice(0, start)}_a_ ${text.slice(start + 2)}`).some((marker) => marker.start === start);
}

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
  const picked = useRef<(Range & { text: string }) | null>(null);
  const [voices, setVoices] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asking, setAsking] = useState<Range | null>(null);

  const markers = voiceMarkers(value);

  useEffect(() => {
    let open = true;
    void markerVoices(place).then((names) => {
      if (!open) return;
      setVoices(names);
      setFailed(names === null);
    });
    return () => {
      open = false;
    };
  }, [place]);

  function type(event: ChangeEvent<HTMLTextAreaElement>) {
    const { value: text, selectionEnd: end } = event.target;
    const typed = (event.nativeEvent as InputEvent).data;
    // Not before the voices are here: the list would open later and take the focus from elsewhere.
    const asks = voices !== null && typed?.endsWith("_") && end >= 2 && asksForVoice(text, end - 2);
    setAsking(asks ? { start: end - 2, end } : null);
    onChange(text);
  }

  /** Once the list has closed: until then it holds the focus that the insertion needs. */
  function replacePicked(event: Event) {
    const choice = picked.current;
    picked.current = null;
    setAsking(null);
    const range = choice ?? asking;
    if (!range || !box.current) return;
    event.preventDefault();
    box.current.focus();
    box.current.setSelectionRange(choice ? range.start : range.end, range.end);
    // Setting the value instead would empty the browser's undo history.
    if (!choice || document.execCommand?.("insertText", false, choice.text)) return;
    onChange(value.slice(0, choice.start) + choice.text + value.slice(choice.end));
  }

  const unknown = voices ? [...new Set(markers.map(({ voice }) => voice))].filter((voice) => !voices.includes(voice)) : [];

  const shown: ReactNode[] = [];
  let at = 0;
  const pickerFor = (range: Range, voice: string | null, trigger: ReactElement) => (
    <SearchSelect
      key={voice === null ? "asking" : `marker-${range.start}`}
      value={voice}
      options={voices ?? []}
      placeholder=""
      trigger={trigger}
      defaultOpen={voice === null}
      modal
      onCloseAutoFocus={replacePicked}
      onChange={(next) => {
        if (!next) return;
        // A word right after the marker would stop it being read as one.
        const gap = voice === null && !/^\s/.test(value.slice(range.end)) ? " " : "";
        picked.current = { start: range.start, end: range.end, text: `_${next}_${gap}` };
      }}
    />
  );
  const asked = asking ? [{ ...asking, voice: null }] : [];
  [...markers, ...asked].sort((a, b) => a.start - b.start).forEach((marker, index) => {
    const { start, end, voice } = marker;
    if (voice === null) {
      shown.push(
        <span key="text-asking" aria-hidden>
          {value.slice(at, start)}
        </span>,
        pickerFor(
          marker,
          null,
          <span aria-hidden className="bg-primary/40 text-primary-ink rounded-sm">
            {value.slice(start, end)}
          </span>,
        ),
      );
      at = end;
      return;
    }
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
        pickerFor(marker, voice, mark)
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
            onChange={type}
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
      {failed && (
        <p role="alert" className="text-destructive text-xs">
          {t.voicesFailed}
        </p>
      )}
    </>
  );
}
