"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";

import { LENGTHS, STORY_KINDS, TELLERS } from "@/lib/stories/types";

import { newSource, type Draft } from "./draft";
import type { ProblemsAt } from "./PartsEditor";
import { KIND_WORDS, LENGTH_WORDS, TELLER_WORDS } from "./words";

function Field({ label, hint, children, problems }: { label: string; hint?: string; children: ReactNode; problems?: ReactNode }) {
  return (
    <div>
      <label className="cat-field">
        <span className="cat-field-label">{label}</span>
        {children}
      </label>
      {hint && <p className="text-muted-foreground mt-1 text-xs">{hint}</p>}
      {problems}
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  words,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  words: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <Field label={label}>
      <select className="cat-select" value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((each) => (
          <option key={each} value={each}>
            {words[each]}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Everything of a story but its lines. */
export function AboutEditor({
  draft,
  zones,
  problemsAt,
  onChange,
  children,
}: {
  draft: Draft;
  zones: ReadonlyMap<number, string>;
  problemsAt: ProblemsAt;
  onChange: (change: Partial<Draft>) => void;
  /** The id field of a story not saved yet. */
  children?: ReactNode;
}) {
  const setSource = (index: number, change: Partial<Draft["sources"][number]>) =>
    onChange({ sources: draft.sources.map((each, i) => (i === index ? { ...each, ...change } : each)) });

  return (
    <section className="bs-panel grid gap-4 p-4" aria-label="About the story">
      <Field label="Title" problems={problemsAt("title")}>
        <input className="cat-select" value={draft.title} onChange={(event) => onChange({ title: event.target.value })} />
      </Field>
      {children}
      <Field label="Teaser" hint="Shown in lists. It is never spoken." problems={problemsAt("teaser")}>
        <textarea className="bs-textarea bs-textarea-quiet field-sizing-content" rows={2} value={draft.teaser} onChange={(event) => onChange({ teaser: event.target.value })} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice label="Who can tell it" value={draft.teller} options={TELLERS} words={TELLER_WORDS} onChange={(teller) => onChange({ teller })} />
        <Choice label="Kind" value={draft.kind} options={STORY_KINDS} words={KIND_WORDS} onChange={(kind) => onChange({ kind })} />
        <Choice label="Length" value={draft.length} options={LENGTHS} words={LENGTH_WORDS} onChange={(length) => onChange({ length })} />
      </div>
      <Field
        label="Zones"
        hint={draft.places.length === 0 ? "None: the story belongs anywhere." : undefined}
        problems={problemsAt("places[")}
      >
        <select
          className="cat-select"
          value=""
          onChange={(event) => onChange({ places: [...draft.places, Number(event.target.value)] })}
        >
          <option value="">Add a zone…</option>
          {[...zones].map(([id, name]) => (
            <option key={id} value={id} disabled={draft.places.includes(id)}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      {draft.places.length > 0 && (
        <ul className="-mt-2 flex flex-wrap gap-1.5" aria-label="Zones of the story">
          {draft.places.map((id) => {
            const name = zones.get(id) ?? `Map ${id}`;
            return (
              <li key={id} className="bs-chip">
                {name}
                <button
                  type="button"
                  className="ml-1 align-middle"
                  aria-label={`Remove ${name}`}
                  onClick={() => onChange({ places: draft.places.filter((each) => each !== id) })}
                >
                  <X className="size-3" aria-hidden />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Field
        label="Races it is about"
        hint="Lowercase words with commas between: orc, nightelf. They have no say in who tells it."
        problems={problemsAt("races[")}
      >
        <input className="cat-select" value={draft.races} onChange={(event) => onChange({ races: event.target.value })} />
      </Field>
      <fieldset className="grid min-w-0 gap-2">
        <legend className="cat-field-label mb-1">Sources</legend>
        {draft.sources.map((source, i) => (
          <div key={source.uid}>
            <div className="flex items-start gap-2">
              <input
                className="cat-select min-w-0 flex-1"
                aria-label={`Name of source ${i + 1}`}
                placeholder="Name"
                value={source.title}
                onChange={(event) => setSource(i, { title: event.target.value })}
              />
              <input
                className="cat-select min-w-0 flex-2"
                aria-label={`Address of source ${i + 1}`}
                placeholder="https://"
                value={source.url}
                onChange={(event) => setSource(i, { url: event.target.value })}
              />
              <button
                type="button"
                className="bs-btn bs-btn-text px-2"
                aria-label={`Remove source ${i + 1}`}
                onClick={() => onChange({ sources: draft.sources.filter((each) => each !== source) })}
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            {problemsAt(`sources[${i}].title`)}
            {problemsAt(`sources[${i}].url`)}
          </div>
        ))}
        <div>
          <button type="button" className="bs-btn" onClick={() => onChange({ sources: [...draft.sources, newSource()] })}>
            Add source
          </button>
        </div>
      </fieldset>
    </section>
  );
}
