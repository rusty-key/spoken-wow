"use client";

import { Fragment, useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type ReactElement, type ReactNode } from "react";

import { usePlace } from "@/components/LangProvider";
import SearchSelect from "@/components/SearchSelect";
import { useUiText } from "@/components/UiTextProvider";
import { markerCanStartAt, markerText, voiceMarkers } from "@/lib/generation/narration";
import { markerVoices } from "@/lib/quests/override-client";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";

type Props = { id: string; value: string; onChange: (text: string) => void };
type Range = { start: number; end: number };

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
  /** Undefined while loading, null when they could not be read. */
  const [voices, setVoices] = useState<string[] | null>();
  const [asking, setAsking] = useState<Range | null>(null);

  const markers = voiceMarkers(value);

  useEffect(() => {
    let open = true;
    void markerVoices(place).then((names) => {
      if (open) setVoices(names);
    });
    return () => {
      open = false;
    };
  }, [place]);

  function type(event: ChangeEvent<HTMLTextAreaElement>) {
    const { value: text, selectionEnd: end } = event.target;
    const typed = (event.nativeEvent as InputEvent).data;
    const start = end - 2;
    // Without the voices yet, the list would open later and take the focus from elsewhere.
    const asks = voices && typed?.endsWith("_") && text.slice(0, end).endsWith("__") && markerCanStartAt(text, start);
    setAsking(asks ? { start, end } : null);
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

  const pickerFor = ({ start, end }: Range, voice: string | null, trigger: ReactElement) => (
    <SearchSelect
      value={voice}
      options={voices ?? []}
      placeholder=""
      trigger={trigger}
      defaultOpen={voice === null}
      modal
      onCloseAutoFocus={replacePicked}
      onChange={(next) => {
        if (!next) return;
        // A word touching the marker would stop it being read as one.
        const gap = voice === null && !/^\s/.test(value.slice(end)) ? " " : "";
        picked.current = { start, end, text: markerText(next) + gap };
      }}
    />
  );

  function markFor(marker: Range & { voice: string }) {
    const { start, end, voice } = marker;
    const missing = unknown.includes(voice);
    const label = fill(t.changeVoice, { voice });
    const mark = (
      <span
        className={cn(
          "rounded-sm box-decoration-clone",
          missing ? "bg-destructive/15 text-destructive" : "bg-primary/20 text-primary-ink",
          voices && [
            "focus-visible:ring-ring pointer-events-auto cursor-pointer outline-none focus-visible:ring-2",
            missing
              ? "hover:bg-destructive/30 aria-expanded:bg-destructive/30"
              : "hover:bg-primary/40 aria-expanded:bg-primary/40",
          ],
        )}
        {...(voices
          ? {
              role: "button",
              tabIndex: 0,
              title: label,
              "aria-label": label,
              onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.currentTarget.click();
              },
            }
          : { "aria-hidden": true })}
      >
        {value.slice(start, end)}
      </span>
    );
    return voices ? pickerFor(marker, voice, mark) : mark;
  }

  // By order, not position: typing before a marker moves it, and a new key would rebuild its list.
  const lit = markers.map((marker, index) => ({ start: marker.start, end: marker.end, key: `marker-${index}`, node: markFor(marker) }));
  if (asking) {
    const trigger = (
      <span aria-hidden className="bg-primary/40 text-primary-ink rounded-sm">
        {value.slice(asking.start, asking.end)}
      </span>
    );
    lit.push({ ...asking, key: "asking", node: pickerFor(asking, null, trigger) });
    lit.sort((a, b) => a.start - b.start);
  }

  const shown: ReactNode[] = [];
  let at = 0;
  for (const { key, start, end, node } of lit) {
    shown.push(
      <Fragment key={key}>
        <span aria-hidden>{value.slice(at, start)}</span>
        {node}
      </Fragment>,
    );
    at = end;
  }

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
      {voices === null && (
        <p role="alert" className="text-destructive text-xs">
          {t.voicesFailed}
        </p>
      )}
    </>
  );
}
