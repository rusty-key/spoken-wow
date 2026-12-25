"use client";

import { ChevronRight, Ear, Loader2, Plus } from "lucide-react";
import { useEffect, useState } from "react";

import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { nextStep, onPage, STEPS, stepNumber, type Doneness, type NextStep } from "@/lib/voice-design/groups";

import DesignForm from "./DesignForm";
import ErrorText from "./ErrorText";
import Offers from "./Offers";
import PickVoice from "./PickVoice";
import { ReferenceClip } from "./PlayButton";
import StatusBadge from "./StatusBadge";
import VersionCard from "./VersionCard";
import { errorText, useActivity } from "./activity";
import { send, useWorkbench, useWorkbenchPlace, type Draft } from "./context";
import type { SlotView } from "./Workbench";

/** `open` and `onToggle` are the workbench's, so Collapse all reaches every slot; `onToggle` stays the same, so a slot redraws only for its own changes. */
export default function SlotRow({
  slot,
  doneness,
  open,
  onToggle,
}: {
  slot: SlotView;
  doneness: Doneness;
  open: boolean;
  onToggle: (slot: string, fold: boolean) => void;
}) {
  const t = useUiText().voiceDesign;
  const { viewer, keys, drafts, setDraft, fillSlot } = useWorkbench();
  const place = useWorkbenchPlace();
  const { track } = useActivity();
  const draft = drafts[slot.name];
  const [newest, heard] = onPage(slot.designs);
  const step = nextStep(newest ?? null, slot.pointedVoiceId);
  const stepLabel: Record<Exclude<NextStep, "design" | "done">, string> = {
    save: t.stepSave,
    sample: t.stepSample,
    verdict: t.stepVerdict,
    revise: t.stepRevise,
    show: t.stepShow,
    adopt: t.stepAdopt,
  };
  const [designing, setDesigning] = useState(false);
  const formOpen = designing || draft !== undefined;
  // An open form stays in view: a draft from Revise or Generate all lands in it.
  const shown = open || formOpen;
  // A slot the page sent in part (a finished one, folded) loads the rest the first time it opens.
  const loading = shown && slot.partial === true;
  useEffect(() => {
    if (!loading) return;
    let gone = false;
    send<{ designs: SlotView["designs"] }>(withLang(place, `/api/voices/design?slot=${encodeURIComponent(slot.name)}`), { method: "GET" })
      .then(({ designs }) => {
        if (!gone) fillSlot(slot.name, designs);
      })
      .catch(() => {
        // The part the page sent stays: the card shows it without the player notes.
      });
    return () => {
      gone = true;
    };
  }, [loading, place, slot.name, fillSlot]);
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  async function draftFromClip() {
    setDrafting(true);
    setDraftError(null);
    try {
      const { draft } = await track({ label: t.draftFromClip, slots: [slot.name] }, () =>
        send<{ draft: { voice_design_prompt: string; preview_text: string; archetype?: string } }>(withLang(place, "/api/voices/design/draft"), {
          body: { slot: slot.name },
        }),
      );
      const next: Draft = { prompt: draft.voice_design_prompt, previewText: draft.preview_text, analysisId: null, archetype: draft.archetype, from: t.geminiDraft };
      setDraft(slot.name, next);
    } catch (err) {
      setDraftError(errorText(err));
    } finally {
      setDrafting(false);
    }
  }
  const close = () => {
    setDesigning(false);
    setDraft(slot.name, null);
  };

  return (
    <article className="vd-slot" id={`slot-${slot.name}`} aria-labelledby={`slot-${slot.name}-title`}>
      <header
        className="vd-slot-head vd-slot-head-fold"
        // The header's own buttons, the reference clip and First version, do their own thing.
        onClick={(event) => {
          if (!(event.target as HTMLElement).closest("button, a, input")) onToggle(slot.name, open);
        }}
      >
        <div className="vd-slot-name">
          <button type="button" className="vd-fold-toggle" aria-expanded={shown} aria-label={slot.name} onClick={() => onToggle(slot.name, open)}>
            <ChevronRight className="vd-chevron" size={16} aria-hidden="true" />
          </button>
          <h3 id={`slot-${slot.name}-title`} className="vd-slot-title">
            {slot.name}
          </h3>
          <StatusBadge doneness={doneness} />
          {/* No line before v1: Design v1 beside it already says what comes first. */}
          {step === "done" ? (
            <span className="vd-next">{t.stepDone}</span>
          ) : step !== "design" ? (
            <span className="vd-next">{fill(t.stepOf, { n: stepNumber(step), total: STEPS.length, step: stepLabel[step] })}</span>
          ) : null}
          {/* Folded or not: an offer on a finished slot would otherwise go unseen. */}
          {slot.offers.length > 0 ? <span className="vd-tag">{fill(t.offerCount, { n: slot.offers.length })}</span> : null}
        </div>
        <div className="vd-slot-actions">
          {/* A version's card plays the clip beside its previews. */}
          {newest ? null : <ReferenceClip slot={slot} />}
          {viewer.designs && !newest && !formOpen && slot.reference ? (
            <>
              {/* Said beside the button: a disabled button's tooltip reaches nobody by keyboard or touch. */}
              {keys.gemini ? null : <span className="vd-muted">{t.analyseNeedsKey}</span>}
              <button
                type="button"
                className="bs-btn"
                title={[t.draftFromClipTitle, t.gameClipNote].join("\n\n")}
                disabled={drafting || !keys.gemini}
                onClick={() => void draftFromClip()}
              >
                {drafting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Ear size={14} aria-hidden="true" />}
                {drafting ? t.analysing : t.draftFromClip}
              </button>
            </>
          ) : null}
          {viewer.designs && !newest && !formOpen ? (
            <button type="button" className="bs-btn" onClick={() => setDesigning(true)}>
              <Plus size={14} aria-hidden="true" />
              {t.firstVersion}
            </button>
          ) : null}
          {viewer.designs ? <PickVoice slot={slot.name} quiet={newest !== undefined} /> : null}
        </div>
        {/* Folded, a slot is just its name: the header is for finding it. */}
        {shown ? (
          <p className="vd-npcs">
            {slot.npcs.length > 0 ? fill(t.usedBy, { npcs: slot.npcs.join(", "), lines: slot.lineCount }) : t.usedByNobody}
          </p>
        ) : null}
      </header>
      {draftError ? <ErrorText message={draftError} /> : null}

      {shown && slot.offers.length > 0 ? <Offers offers={slot.offers} /> : null}
      {shown && newest ? <VersionCard key={newest.id} design={newest} slot={slot} newest /> : null}
      {/* Folded so the version being worked on is the one in view; the older one is a click away. */}
      {shown && heard ? <VersionCard key={heard.id} design={heard} slot={slot} newest={false} folded /> : null}

      {formOpen ? (
        <div id={`design-${slot.name}`}>
          <DesignForm
            // A draft arriving while the form is open replaces what it shows; the form reads it once.
            key={draft ? `${draft.from}\n${draft.prompt}` : "manual"}
            slot={slot}
            initial={draft ?? null}
            onDone={close}
          />
        </div>
      ) : null}
    </article>
  );
}
