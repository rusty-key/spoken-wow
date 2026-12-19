"use client";

import { Loader2, Sparkles, X } from "lucide-react";
import { useState } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import type { Weight } from "@/lib/voice-design/judging";
import { noteKey, notesOf, themeKey, VERDICTS, type Design, type FeedbackNote, type FeedbackSummary, type Verdict } from "@/lib/voice-design/types";

import { designAudioUrl, useWorkbench, useWorkbenchPlace } from "./context";
import PlayButton from "./PlayButton";
import InlineConfirm from "./InlineConfirm";

const day = (iso: string) => iso.slice(0, 10);

/** Notes a round shows until "Show all" is pressed: the newest. */
export const NOTES_SHOWN = 3;

const USEFUL = { high: "usefulHigh", medium: "usefulMedium", low: "usefulLow" } as const satisfies Record<Weight, string>;

/** Where a note stands against the summary: its theme, read and left out, or not read. */
type Placement = { theme: string; usefulness: Weight } | "left-out" | "new";

function themesOf(summary: FeedbackSummary): Map<string, FeedbackSummary["categories"][number]> {
  return new Map(summary.categories.flatMap((category) => category.notes.map((key) => [key, category] as const)));
}

function placementOf(summary: FeedbackSummary, themes: ReturnType<typeof themesOf>, key: string, note: FeedbackNote): Placement {
  // Compared by text: a player who changes only their verdict bumps the note's time too.
  if (summary.read[key] !== note.note) return "new";
  const theme = themes.get(key);
  return theme ? { theme: theme.name, usefulness: theme.usefulness } : "left-out";
}

export const verdictLabels = (t: ReturnType<typeof useUiText>["voiceDesign"]): Record<Verdict, string> => ({
  fits: t.verdictFits,
  close: t.verdictClose,
  off: t.verdictOff,
  skip: t.verdictSkip,
});

/** What players said about each showing of a version, newest showing first. */
export default function FeedbackResults({
  design,
  can,
  disabled,
  onHide,
  picked,
  onPick,
  summarising,
  onSummarise,
}: {
  design: Design;
  can: boolean;
  disabled: boolean;
  onHide: (showingId: number, voter: string) => void;
  /** Notes and summary themes ticked to go with the next verdict, by `noteKey` and `themeKey`. */
  picked: ReadonlySet<string>;
  onPick: (key: string, on: boolean) => void;
  summarising: boolean;
  onSummarise: () => void;
}) {
  const t = useUiText().voiceDesign;
  const { lang, keys } = useWorkbench();
  const place = useWorkbenchPlace();
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [hiding, setHiding] = useState<string | null>(null);
  if (design.showings.length === 0) return null;
  const verdict = verdictLabels(t);
  const summary = design.feedbackSummary;
  const notes = notesOf(design.showings);
  const visible = new Set(notes.map(({ key }) => key));
  const themes = summary ? themesOf(summary) : null;
  const useful = summary ? summary.categories.flatMap((category, index) => (category.usefulness === "high" ? [themeKey(summary.createdAt, index)] : [])) : [];
  const unread = summary ? notes.filter(({ key, note }) => placementOf(summary, themes!, key, note) === "new").length : notes.length;
  return (
    <section className="vd-feedback" aria-label={t.feedbackLabel}>
      <div className="vd-feedback-head">
        <p className="bs-label">{t.feedbackLabel}</p>
        {can && notes.length > 0 ? (
          <button
            type="button"
            className="bs-btn vd-tip"
            data-tip={keys.anthropic ? t.summariseTitle : t.summariseNoKey}
            disabled={disabled || !keys.anthropic}
            onClick={onSummarise}
          >
            {summarising ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
            {summary ? t.summariseAgain : t.summarise}
          </button>
        ) : null}
      </div>
      {summary ? (
        <section className="vd-summary" aria-label={t.summaryLabel}>
          <div className="vd-summary-head">
            <p className="vd-muted">
              {fill(t.summaryBy, { who: summary.createdByName ?? t.someone, when: day(summary.createdAt) })}
              {unread > 0 ? ` · ${fill(t.summaryNewSince, { n: unread })}` : ""}
            </p>
            {can && useful.length > 0 ? (
              <button
                type="button"
                className="bs-btn bs-btn-text"
                title={t.pickUsefulTitle}
                disabled={disabled || useful.every((key) => picked.has(key))}
                onClick={() => useful.forEach((key) => onPick(key, true))}
              >
                {t.pickUseful}
              </button>
            ) : null}
          </div>
          <ol className="vd-summary-themes">
            {summary.categories.map((category, index) => {
              const key = themeKey(summary.createdAt, index);
              const body = (
                <>
                  <span className="vd-theme-head">
                    <span className="vd-theme-name">{category.name}</span>
                    <span className="vd-muted">{fill(t.summaryNoteCount, { n: category.notes.filter((note) => visible.has(note)).length })}</span>
                    {/* Tapped to read why on touch, which inside the row's label would tick the theme too. */}
                    <span
                      className="vd-tag vd-tip"
                      data-useful={category.usefulness}
                      data-tip={category.why}
                      tabIndex={0}
                      onClick={(event) => event.preventDefault()}
                    >
                      {t[USEFUL[category.usefulness]]}
                    </span>
                  </span>
                  <span className="vd-theme-summary">{category.summary}</span>
                </>
              );
              return (
                <li key={index} data-picked={picked.has(key) || undefined}>
                  {/* The whole row ticks: the box alone is a small target beside a paragraph. */}
                  {can ? (
                    <label className="vd-theme">
                      <Checkbox
                        className="vd-pick"
                        aria-label={fill(t.pickThemeFor, { theme: category.name })}
                        title={t.pickThemeTitle}
                        checked={picked.has(key)}
                        disabled={disabled}
                        onCheckedChange={(on) => onPick(key, on === true)}
                      />
                      <span className="vd-theme-body">{body}</span>
                    </label>
                  ) : (
                    <div className="vd-theme">
                      <span className="vd-theme-body">{body}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
      {design.showings.map((showing) => {
        const total = Object.values(showing.counts).reduce((sum, n) => sum + n, 0);
        return (
          <div key={showing.id} className="vd-feedback-round">
            <p className="vd-muted">{fill(t.shownBy, { who: showing.createdByName ?? t.someone, when: day(showing.createdAt) })}</p>
            {/* Votes and notes are about these lines; once voiced again, the card's own lines are others. */}
            {showing.samples && showing.linesChanged ? (
              <div className="vd-round-lines">
                <span className="vd-muted">{t.roundLines}</span>
                {showing.samples.map((line, index) => (
                  <PlayButton
                    key={line.sha256 + index}
                    clip={{ src: designAudioUrl(place, line.sha256), title: line.npcName ?? design.slot, meta: t.roundLines, subtitle: line.text ?? "" }}
                  >
                    {fill(t.roundLineN, { n: index + 1 })}
                  </PlayButton>
                ))}
              </div>
            ) : null}
            {total === 0 ? (
              <p className="vd-muted">{t.feedbackNone}</p>
            ) : (
              <>
                <VoteShare counts={showing.counts} label={verdict.fits} />
                <ul className="vd-feedback-counts" aria-label={t.feedbackCountsLabel}>
                  {VERDICTS.map((key) => (
                    <li key={key} className="vd-tag" data-verdict={key} data-none={showing.counts[key] === 0 || undefined}>
                      {verdict[key]} <strong>{showing.counts[key]}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {showing.notes.length > 0 ? (
              <ol className="vd-feedback-notes">
                {(expanded.has(showing.id)
                  ? showing.notes
                  : // A ticked note still goes with the verdict, so folding never hides it.
                    showing.notes.filter((note, index) => index < NOTES_SHOWN || picked.has(noteKey(showing.id, note.voter)))
                ).map((note) => (
                  <li key={note.voter} className="vd-review">
                    {can ? (
                      <Checkbox
                        className="vd-pick"
                        aria-label={fill(t.pickNoteFor, { who: note.who ?? t.anonymous })}
                        title={t.pickNoteTitle}
                        checked={picked.has(noteKey(showing.id, note.voter))}
                        disabled={disabled}
                        onCheckedChange={(on) => onPick(noteKey(showing.id, note.voter), on === true)}
                      />
                    ) : null}
                    <span className="vd-tag" data-verdict={note.verdict}>
                      {verdict[note.verdict]}
                    </span>
                    <span className="vd-muted">
                      {note.who ?? t.anonymous} · {day(note.at)}
                    </span>
                    <span className="vd-review-note">{note.note}</span>
                    {summary ? <PlacementTag placement={placementOf(summary, themes!, noteKey(showing.id, note.voter), note)} /> : null}
                    {/* Hiding cannot be undone from here, so it asks first, the same as removing a verdict. */}
                    {can ? (
                      <InlineConfirm
                        question={t.hideNoteConfirm}
                        label={t.hideNote}
                        open={hiding === noteKey(showing.id, note.voter)}
                        disabled={disabled}
                        Icon={X}
                        onCancel={() => setHiding(null)}
                        onConfirm={() => {
                          setHiding(null);
                          onHide(showing.id, note.voter);
                        }}
                        trigger={
                          <button
                            type="button"
                            className="vd-mark vd-review-remove"
                            title={t.hideNoteTitle}
                            disabled={disabled}
                            onClick={() => setHiding(noteKey(showing.id, note.voter))}
                          >
                            <X size={14} aria-hidden="true" />
                            <span className="sr-only">{fill(t.hideNoteFor, { who: note.who ?? t.anonymous })}</span>
                          </button>
                        }
                      />
                    ) : null}
                  </li>
                ))}
              </ol>
            ) : null}
            {showing.notes.length > NOTES_SHOWN ? (
              <button
                type="button"
                className="bs-btn bs-btn-text vd-notes-toggle"
                aria-expanded={expanded.has(showing.id)}
                onClick={() =>
                  setExpanded((current) => {
                    const next = new Set(current);
                    if (!next.delete(showing.id)) next.add(showing.id);
                    return next;
                  })
                }
              >
                {expanded.has(showing.id) ? t.notesShowFewer : fill(t.notesShowAll, { n: showing.notes.length })}
              </button>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/**
 * The answers as one bar and the share that fits, so nobody adds up the counts. Skips are no
 * opinion and stay out of it, as they do in the players filter.
 */
function VoteShare({ counts, label }: { counts: Record<"fits" | "close" | "off" | "skip", number>; label: string }) {
  const answered = counts.fits + counts.close + counts.off;
  if (answered === 0) return null;
  const share = (n: number) => `${(n / answered) * 100}%`;
  return (
    <div className="vd-vote-share">
      <span className="vd-vote-bar" aria-hidden="true">
        <span data-verdict="fits" style={{ width: share(counts.fits) }} />
        <span data-verdict="close" style={{ width: share(counts.close) }} />
        <span data-verdict="off" style={{ width: share(counts.off) }} />
      </span>
      <strong>
        {label} {Math.round((counts.fits / answered) * 100)}%
      </strong>
    </div>
  );
}

function PlacementTag({ placement }: { placement: Placement }) {
  const t = useUiText().voiceDesign;
  const [data, tip, label] =
    placement === "new"
      ? [{ "data-placement": "new" }, t.noteNewTitle, t.noteNew]
      : placement === "left-out"
        ? [{ "data-placement": "left-out" }, t.noteLeftOutTitle, t.noteLeftOut]
        : [{ "data-useful": placement.usefulness }, t.noteInSummaryTitle, placement.theme];
  return (
    <span className="vd-tag vd-tip" {...data} data-tip={tip} tabIndex={0}>
      {label}
    </span>
  );
}
