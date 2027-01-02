"use client";

import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { byteLength, MAX_LINE_BYTES } from "@/lib/stories/validate";
import { LINE_KINDS, linePath, type LineKind } from "@/lib/stories/types";
import { cn } from "@/lib/utils";

import { LineClips, type Voicing } from "./LineClips";
import { moved, newLine, newPart, type DraftLine, type DraftPart } from "./draft";

export type ProblemsAt = (path: string) => ReactNode;

// Chat takes no line breaks, and a paste often ends in one.
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, " ");

const VERBS: Record<LineKind, string> = { say: "Says", yell: "Yells", emote: "Emotes" };

function RowButtons({
  name,
  index,
  count,
  onMove,
  onRemove,
}: {
  name: string;
  index: number;
  count: number;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  return (
    <span className="flex flex-none">
      <button type="button" className="bs-btn bs-btn-text px-2" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => onMove(-1)}>
        <ArrowUp className="size-4" aria-hidden />
      </button>
      <button type="button" className="bs-btn bs-btn-text px-2" aria-label={`Move ${name} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
        <ArrowDown className="size-4" aria-hidden />
      </button>
      <button type="button" className="bs-btn bs-btn-text px-2" aria-label={`Remove ${name}`} disabled={count === 1} onClick={onRemove}>
        <Trash2 className="size-4" aria-hidden />
      </button>
    </span>
  );
}

function LineRow({
  line,
  name,
  problems,
  voiceProblems,
  buttons,
  disabled,
  clips,
  onChange,
}: {
  line: DraftLine;
  name: string;
  problems: ReactNode;
  voiceProblems: ReactNode;
  buttons: ReactNode;
  disabled: boolean;
  clips: ReactNode;
  onChange: (line: DraftLine) => void;
}) {
  const bytes = byteLength(line.text.trim());
  return (
    <li id={line.id ?? undefined} className="grid scroll-mt-24 gap-1 px-4 py-3">
      <fieldset disabled={disabled} className="flex min-w-0 flex-wrap items-start gap-2 sm:flex-nowrap">
        <span className="w-24 flex-none">
          <select
            className="cat-select"
            aria-label={`How ${name} is told`}
            value={line.kind}
            onChange={(event) => onChange({ ...line, kind: event.target.value as LineKind })}
          >
            {LINE_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {VERBS[kind]}
              </option>
            ))}
          </select>
        </span>
        <textarea
          className="bs-textarea bs-textarea-quiet field-sizing-content order-last min-w-0 flex-1 basis-full sm:order-none sm:basis-0"
          aria-label={name}
          rows={2}
          value={line.text}
          onChange={(event) => onChange({ ...line, text: oneLine(event.target.value) })}
        />
        <span
          className={cn("w-14 flex-none pt-1.5 text-right text-xs tabular-nums", bytes > MAX_LINE_BYTES ? "text-destructive" : "text-muted-foreground")}
          title="Bytes of the longest message chat takes"
        >
          {bytes}/{MAX_LINE_BYTES}
        </span>
        {buttons}
      </fieldset>
      {problems}
      {line.kind !== "emote" && line.voiceText !== null && (
        <label className="grid gap-1 sm:ml-26">
          <span className="text-xs text-muted-foreground">
            Voice text: the same words, with directions such as [sighs] or [short pause]. Players do not see it.
          </span>
          <textarea
            className="bs-textarea bs-textarea-quiet field-sizing-content min-w-0"
            aria-label={`Voice text of ${name}`}
            rows={2}
            disabled={disabled}
            value={line.voiceText}
            onChange={(event) => onChange({ ...line, voiceText: oneLine(event.target.value) })}
          />
        </label>
      )}
      {voiceProblems}
      {line.kind !== "emote" && !disabled && (
        <div className="sm:ml-24">
          <button
            type="button"
            className="bs-btn bs-btn-text"
            aria-label={`${line.voiceText === null ? "Add" : "Remove"} the voice text of ${name}`}
            onClick={() => onChange({ ...line, voiceText: line.voiceText === null ? line.text : null })}
          >
            {line.voiceText === null ? "Add voice text" : "Remove voice text"}
          </button>
        </div>
      )}
      {clips}
    </li>
  );
}

export function PartsEditor({
  parts,
  problemsAt,
  disabled,
  voicing,
  onChange,
}: {
  parts: DraftPart[];
  problemsAt: ProblemsAt;
  /** The text cannot be edited. Its audio still plays, and may still be voiced. */
  disabled: boolean;
  voicing: Voicing;
  onChange: (parts: DraftPart[]) => void;
}) {
  const clipsByLine = useMemo(() => Map.groupBy(voicing.audio.clips, (clip) => clip.line), [voicing.audio.clips]);
  const setPart = (index: number, part: DraftPart) => onChange(parts.map((each, p) => (p === index ? part : each)));

  return (
    <>
      {parts.map((part, p) => {
        const setLines = (lines: DraftLine[]) => setPart(p, { ...part, lines });
        return (
          <section key={part.uid} className="bs-panel" aria-label={`Part ${p + 1}`}>
            <fieldset disabled={disabled} className="bs-panel-head min-w-0 flex-nowrap!">
              <div className="max-w-md min-w-0 flex-1">
                <input
                  className="cat-select"
                  aria-label={`Title of part ${p + 1}`}
                  placeholder={`Title of part ${p + 1}`}
                  value={part.title}
                  onChange={(event) => setPart(p, { ...part, title: event.target.value })}
                />
                {problemsAt(`parts[${p}].title`)}
              </div>
              <RowButtons
                name={`part ${p + 1}`}
                index={p}
                count={parts.length}
                onMove={(by) => onChange(moved(parts, p, by))}
                onRemove={() => {
                  const written = part.lines.some((line) => line.text.trim());
                  if (!written || window.confirm(`Remove part ${p + 1} and its lines?`)) onChange(parts.filter((each) => each !== part));
                }}
              />
            </fieldset>
            <ol className="bs-rows">
              {part.lines.map((line, l) => {
                const name = `line ${l + 1} of part ${p + 1}`;
                const path = linePath(p, l);
                return (
                  <LineRow
                    key={line.uid}
                    line={line}
                    name={name}
                    disabled={disabled}
                    // An emote is silent, and what is stored of a line just made one is on its way out.
                    clips={line.id && line.kind !== "emote" && <LineClips clips={clipsByLine.get(line.id) ?? []} name={name} voicing={voicing} />}
                    problems={
                      <>
                        {problemsAt(path)}
                        {problemsAt(`${path}.id`)}
                      </>
                    }
                    voiceProblems={problemsAt(`${path}.voiceText`)}
                    onChange={(next) => setLines(part.lines.map((each, i) => (i === l ? next : each)))}
                    buttons={
                      <RowButtons
                        name={name}
                        index={l}
                        count={part.lines.length}
                        onMove={(by) => setLines(moved(part.lines, l, by))}
                        onRemove={() => {
                          if (!line.text.trim() || window.confirm(`Remove ${name}?`)) setLines(part.lines.filter((each) => each !== line));
                        }}
                      />
                    }
                  />
                );
              })}
            </ol>
            <div className="px-4 pb-3">
              <button type="button" className="bs-btn" disabled={disabled} onClick={() => setLines([...part.lines, newLine()])}>
                Add line
              </button>
            </div>
          </section>
        );
      })}
      {problemsAt("parts")}
      <div>
        <button type="button" className="bs-btn" disabled={disabled} onClick={() => onChange([...parts, newPart()])}>
          Add part
        </button>
      </div>
    </>
  );
}
