"use client";

import { AudioLines, Blend, Check, ChevronDown, ChevronRight, Dices, Drama, Eye, GitCompare, Loader2, MoreHorizontal, Pencil, RefreshCw, Save, Shuffle, SlidersHorizontal, Sparkles, Trash2, Undo2, UserCheck, Wand2, X, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useUiText } from "@/components/UiTextProvider";
import { withLang } from "@/lib/lang";
import { fill } from "@/lib/site-text/format";
import { cn } from "@/lib/utils";
import { isPicked, isRevisable, nextStep } from "@/lib/voice-design/groups";
import { designName, PREVIEWS_PER_DESIGN, recommendedPreview } from "@/lib/voice-design/limits";
import type { JudgedDifference } from "@/lib/voice-design/difference";
import type { Against } from "@/lib/voice-design/judging";
import {
  heldSampleMarks,
  isTheme,
  JUDGE_KEY,
  JUDGE_NAME,
  JUDGES,
  noteKey,
  pickedThemes,
  type ClipMark,
  type Design,
  type DirectedTake,
  type DirectionTarget,
  type Judge,
  type LiveSample,
  type Measures,
  type Observation,
} from "@/lib/voice-design/types";

import CompareTake, { takeLabel } from "./CompareTake";
import DifferencePanel, { type Answer } from "./DifferencePanel";
import DirectionsPanel from "./DirectionsPanel";
import ErrorText from "./ErrorText";
import { keepStored, readStored, session } from "./stored";
import InlineConfirm from "./InlineConfirm";
import FeedbackResults, { verdictLabels } from "./FeedbackResults";
import PlayButton, { ReferenceClip } from "./PlayButton";
import StatusBadge from "./StatusBadge";
import { errorText, useActivity } from "./activity";
import { designAndRemixFrom, designAudioUrl, designFrom, remixFrom, requestRevision, send, useWorkbench, useWorkbenchPlace, type Draft } from "./context";
import RemixSettingsFields from "./RemixSettings";
import SampleSettingsDialog from "./SampleSettingsDialog";
import type { SlotView } from "./Workbench";

const day = (iso: string) => iso.slice(0, 10);

/** A two-call action's failure names its call: Gemini's and ElevenLabs' errors read alike. */
async function stage<T>(step: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    throw new Error(`${step} failed: ${errorText(err)}`);
  }
}
const one = (value: number) => value.toFixed(1);
const two = (value: number) => value.toFixed(2);

/** The s-level, which the pick mostly turns on; every other measure is in its tooltip. */
function MeasureLine({ measures }: { measures: Measures | null }) {
  const t = useUiText().voiceDesign;
  if (measures?.ess === undefined) return null;
  const { ess, decay, level, f0Hz, hnrDb, alphaRatioDb } = measures;
  const detail = [
    decay !== undefined && level !== undefined ? fill(t.previewMetrics, { ess: two(ess), decay: one(decay), level: one(level) }) : null,
    f0Hz !== undefined && hnrDb !== undefined && alphaRatioDb !== undefined
      ? `${fill(t.measures, { f0: Math.round(f0Hz), hnr: one(hnrDb), alpha: one(alphaRatioDb) })}\n${t.measuresTitle}`
      : null,
    t.previewMetricsTitle,
  ];
  return (
    <span className="vd-measures vd-tip" data-tip={detail.filter(Boolean).join("\n")} tabIndex={0}>
      {fill(t.essShort, { ess: two(ess) })}
    </span>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  if (typeof value !== "string" || !value) return null;
  return (
    <>
      <p className="bs-label vd-gap">{label}</p>
      <p className="bs-text bs-text-en">{value}</p>
    </>
  );
}

/** Preview marks are left out: nothing here shows them, so they would ride along unseen. */
const currentMarks = (design: Design): Record<string, ClipMark> => heldSampleMarks(design.reviews.at(-1), design);

function Marks({ line, value, onChange, disabled }: { line: number; value: ClipMark | undefined; onChange: (mark: ClipMark | undefined) => void; disabled: boolean }) {
  const t = useUiText().voiceDesign;
  return (
    <span className="vd-marks" role="group" aria-label={fill(t.markLabelFor, { n: line })}>
      <button
        type="button"
        className="vd-mark vd-tip"
        data-mark="good"
        aria-pressed={value === "good"}
        disabled={disabled}
        onClick={() => onChange(value === "good" ? undefined : "good")}
        data-tip={t.markGoodTitle}
      >
        <Check size={14} aria-hidden="true" />
        <span className="sr-only">{t.markGood}</span>
      </button>
      <button
        type="button"
        className="vd-mark vd-tip"
        data-mark="off"
        aria-pressed={value === "off"}
        disabled={disabled}
        onClick={() => onChange(value === "off" ? undefined : "off")}
        data-tip={t.markOffTitle}
      >
        <X size={14} aria-hidden="true" />
        <span className="sr-only">{t.markOff}</span>
      </button>
    </span>
  );
}

function DifferenceButton({ title, working, disabled, onClick }: { title: string; working: boolean; disabled: boolean; onClick: () => void }) {
  const t = useUiText().voiceDesign;
  return (
    <button type="button" className="bs-btn bs-btn-text" title={title} disabled={disabled} onClick={onClick}>
      {working ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <GitCompare size={14} aria-hidden="true" />}
      {t.difference}
    </button>
  );
}

/** `skipped` keeps unticked fixes' indexes rather than removing them, so ticking again restores them. */
type DraftObservation = Observation & { skipped?: number[] };

const keepFix = (seen: DraftObservation, fix: number, keep: boolean): DraftObservation => {
  const skipped = (seen.skipped ?? []).filter((at) => at !== fix);
  return { ...seen, skipped: keep ? skipped : [...skipped, fix] };
};

const keptFixes = ({ skipped, fixes }: Pick<DraftObservation, "skipped" | "fixes">) => fixes?.filter((_, index) => !skipped?.includes(index)) ?? [];

const toSend = ({ skipped, fixes, ...seen }: DraftObservation): Observation => {
  const kept = keptFixes({ skipped, fixes });
  return kept.length ? { ...seen, fixes: kept, adopted: true } : seen;
};

/** What's different's findings on a verdict, labelled as what a judge observed rather than what the reviewer wants. */
function Observations({
  items,
  version,
  onRemove,
  onKeep,
}: {
  items: DraftObservation[];
  version: string;
  onRemove?: (index: number) => void;
  onKeep?: (index: number, fix: number, keep: boolean) => void;
}) {
  const t = useUiText().voiceDesign;
  return (
    <ul className="vd-review-players vd-observations" aria-label={t.observationsLabel}>
      {items.map((seen, index) => (
        <li key={index}>
          <span className="vd-tag">
            {seen.against === undefined
              ? fill(t.observedBy, { judge: JUDGE_NAME[seen.by], v: version })
              : seen.against === "reference"
                ? fill(t.observedByReference, { judge: JUDGE_NAME[seen.by], v: version })
                : fill(t.observedByTake, { judge: JUDGE_NAME[seen.by], v: version, n: seen.against })}
          </span>{" "}
          {seen.note}
          {onRemove ? (
            <button type="button" className="vd-mark vd-review-remove" title={t.removeObservation} onClick={() => onRemove(index)}>
              <X size={14} aria-hidden="true" />
              <span className="sr-only">{t.removeObservation}</span>
            </button>
          ) : null}
          {/* Fixes saved before the reviewer could pick them were never chosen, so they stay hidden. */}
          {seen.fixes?.length && (onKeep || seen.adopted) ? (
            <ul className="vd-review-players vd-fixes" aria-label={t.adoptedFixes}>
              {seen.fixes.map((fix, at) => (
                <li key={at}>
                  {onKeep ? (
                    <Checkbox
                      className="vd-pick"
                      aria-label={fix}
                      title={t.adoptFixTitle}
                      checked={!seen.skipped?.includes(at)}
                      onCheckedChange={(on) => onKeep(index, at, on === true)}
                    />
                  ) : null}
                  <span>{fix}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The newest version carries the slot's next step; an older one can only be started from again. */
export default function VersionCard({ design, slot, newest, folded = false }: { design: Design; slot: SlotView; newest: boolean; folded?: boolean }) {
  const t = useUiText().voiceDesign;
  // A folded card is its header alone, opened from the header.
  const [open, setOpen] = useState(!folded);
  const { lang, viewer, keys, own, sampleSettings, live, updateDesign, removeDesign, setDraft, remixSettings, pointSlot } = useWorkbench();
  const place = useWorkbenchPlace();
  const slotSettings = sampleSettings[slot.name];
  const { rate, modelId: model } = slotSettings ?? own;
  const last = design.reviews.at(-1);
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const verdictLabel = verdictLabels(t);
  const previewLine = slot.previewLines[design.previewText];
  const recommended = recommendedPreview(design.previews.map((preview) => preview.measures));
  const [clips, setClips] = useState<Record<string, ClipMark>>(() => currentMarks(design));
  // A removed verdict or lines voiced again: the marks start over from what still applies.
  const takes = design.samples.map((sample) => sample.sha256);
  const referenceTake = design.referenceSample?.sha256;
  const [marksFor, setMarksFor] = useState({ review: last?.id, takes, referenceTake });
  // Each judge's answer, by sample position, with the takes it compared: an answer arriving after the line was
  // voiced again, or compared with another take, would read as one about the takes shown now.
  const [differences, setDifferences] = useState<Record<number, { takes: string; answers: Partial<Record<Judge, Answer>> }>>({});
  // Kept with the take they describe: the reference text voiced again leaves them behind.
  const [referenceDifference, setReferenceDifference] = useState<{ sha256: string; answers: Partial<Record<Judge, Answer>> } | null>(null);
  const [observations, setObservations] = useState<DraftObservation[]>([]);
  // The take each sample line is compared with, by `position:lineId` so a line voiced as another falls back to its default.
  const [against, setAgainst] = useState<Record<string, number | null>>({});
  const takeKey = (sample: { position: number; lineId: string }) => `${sample.position}:${sample.lineId}`;
  if (marksFor.review !== last?.id || marksFor.takes.join() !== takes.join() || marksFor.referenceTake !== referenceTake) {
    setMarksFor({ review: last?.id, takes, referenceTake });
    if (marksFor.review === last?.id) {
      // Lines voiced again: what was marked on the lines left as they were still holds.
      const kept = new Set(takes.flatMap((sha, position) => (marksFor.takes[position] === sha ? [position] : [])));
      const keeps = (key: string) => !key.startsWith("sample:") || kept.has(Number(key.slice("sample:".length)));
      setClips(Object.fromEntries(Object.entries(clips).filter(([key]) => keeps(key))));
    } else {
      setClips(currentMarks(design));
    }
    // Observations describe the takes compared, so any take voiced again clears them.
    setObservations([]);
  }
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmBack, setConfirmBack] = useState(false);
  const [confirmAdopt, setConfirmAdopt] = useState(false);
  const [keepCurrent, setKeepCurrent] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [linesMenuOpen, setLinesMenuOpen] = useState(false);
  const [direction, setDirection] = useState(slot.direction);
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [lineMenu, setLineMenu] = useState<number | null>(null);
  const [directing, setDirecting] = useState<DirectionTarget | null>(null);

  // The review in progress survives a reload, but only onto the verdict and takes it was made against.
  const draftKey = `spoken.voiceDesign.review.${design.id}`;
  const draftFor = `${last?.id ?? ""}|${design.sampledAt ?? ""}|${takes.join()}|${referenceTake ?? ""}`;
  const [draftLoaded, setDraftLoaded] = useState(false);
  useEffect(() => {
    const kept = readStored(session, draftKey) as Partial<{ for: string; note: string; clips: Record<string, ClipMark>; picked: string[]; observations: DraftObservation[] }> | null;
    if (kept?.for === draftFor) {
      setNote(kept.note ?? "");
      setClips(kept.clips ?? {});
      setPicked(new Set(kept.picked ?? []));
      setObservations(kept.observations ?? []);
    }
    setDraftLoaded(true);
    // Read once per card: later changes are this tab's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Only notes and themes still listed: one hidden or summarised away since it was ticked has no box left to untick.
  const pickedPlayers = design.showings.flatMap((showing) =>
    showing.notes.filter((n) => picked.has(noteKey(showing.id, n.voter))).map((n) => ({ showingId: showing.id, voter: n.voter })),
  );
  const pickedThemeIndexes = pickedThemes(design.feedbackSummary, picked);
  const saved = currentMarks(design);
  const changedMarks = [...new Set([...Object.keys(saved), ...Object.keys(clips)])].filter((key) => saved[key] !== clips[key]).length;
  const unsaved = [
    changedMarks > 0 ? fill(t.unsavedMarks, { n: changedMarks }) : null,
    pickedPlayers.length > 0 ? fill(t.unsavedPicked, { n: pickedPlayers.length }) : null,
    pickedThemeIndexes.length > 0 ? fill(t.unsavedThemes, { n: pickedThemeIndexes.length }) : null,
    observations.length > 0 ? fill(t.unsavedObservations, { n: observations.length }) : null,
    note.trim() ? t.unsavedNote : null,
  ].filter((part) => part !== null);
  const pending = unsaved.length > 0;
  // Needs work must say what to change. An observation says it only once a fix is kept; alone it describes the take.
  const hasReason =
    note.trim() !== "" || pickedPlayers.length > 0 || pickedThemeIndexes.length > 0 || observations.some((seen) => keptFixes(seen).length > 0);
  // Only what the verdict has not taken yet is kept, so a given verdict leaves nothing behind.
  useEffect(() => {
    if (draftLoaded) keepStored(session, draftKey, pending ? { for: draftFor, note, clips, picked: [...picked], observations } : null);
  }, [draftLoaded, pending, draftKey, draftFor, note, clips, picked, observations]);
  // One button per card is the gold one: the newest version's next step. An older card has none.
  const next = newest ? nextStep(design, slot.pointedVoiceId) : null;

  const audio = (sha: string) => designAudioUrl(place, sha);
  const holds = design.holderId === viewer.id;
  const hasVoice = design.voiceId !== null && design.voiceDeletedAt === null;
  const can = viewer.designs;
  const fromAccount = isPicked(design);
  const adopted = hasVoice && slot.pointedVoiceId === design.voiceId;
  const sampleChars = design.samples.length > 0 ? design.samples.reduce((sum, s) => sum + s.text.length, 0) : slot.sampleChars;
  const tag = `v${design.version}`;
  const again = design.samples.length > 0;
  const SampleIcon = busy === "sample" ? Loader2 : again ? RefreshCw : AudioLines;

  const { track, start } = useActivity();
  /**
   * One action at a time per card, its failure said on the card. Only a long action gets a `label`:
   * a toast for a click that finishes at once is noise.
   */
  async function run(what: string, work: () => Promise<void>, label?: string): Promise<boolean> {
    setBusy(what);
    setError(null);
    try {
      await (label === undefined ? work() : track({ label, slots: [slot.name] }, work));
      return true;
    } catch (err) {
      setError(errorText(err));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const act = (what: string, url: string, init: { method?: string; body?: unknown } = {}, label?: string) =>
    run(
      what,
      async () => {
        const { design, live } = await send<{ design: Design; live?: Record<string, LiveSample> }>(withLang(place, url), init);
        updateDesign(design, live);
      },
      label,
    );

  const save = (index: number) => act(`save-${index}`, `/api/voices/design/${design.id}/voice`, { body: { preview: index } }, t.saveAsVoice);

  const saveButton = (index: number, primary: boolean, onClick: () => void) => (
    <button
      type="button"
      className={cn("bs-btn vd-tip", primary && "bs-btn-primary")}
      data-tip={design.isPublic ? t.lockedTitle : fill(hasVoice ? t.replaceCost : t.saveCost, { name: designName(design) })}
      disabled={busy !== null || !keys.elevenlabs || design.isPublic}
      onClick={onClick}
    >
      {busy === `save-${index}` ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
      {t.saveAsVoice}
    </button>
  );

  const adopt = () =>
    run("adopt", async () => {
      await send(withLang(place, `/api/voices/${slot.name}/adopt`), { body: { voiceId: design.voiceId, silent: keepCurrent } });
      setConfirmAdopt(false);
      pointSlot(slot.name, design.voiceId!);
    });

  // Always sent, empty too: it stands in for the slot's accent, so clearing it is heard clean.
  const directed = { direction: direction.trim() };
  const lineCost = (text: string) => fill(t.lineCost, { credits: Math.max(1, Math.round(text.length * rate)), model });
  const voice = (lines: "same" | "other", position?: number) =>
    act(
      position === undefined ? "sample" : `sample-${position}-${lines}`,
      `/api/voices/design/${design.id}/samples`,
      { body: { lines, position, ...directed } },
      position !== undefined ? t.resampleLine : again ? t.resample : t.sample,
    );
  const voicesLines = can && hasVoice && holds;
  // The take's own text once voiced: it carries the accent tag and direction that are charged for.
  const reference = design.referenceSample?.text ?? slot.referenceText;
  const voiceReference = () =>
    act("reference", `/api/voices/design/${design.id}/reference-sample`, { body: directed }, t.referenceVoice);

  const directionsButton = (target: DirectionTarget) => (
    <button
      type="button"
      className="bs-btn bs-btn-text"
      aria-expanded={directing === target}
      title={t.directionsTitle}
      disabled={busy !== null}
      onClick={() => setDirecting((open) => (open === target ? null : target))}
    >
      <Drama size={14} aria-hidden="true" />
      {t.directions}
    </button>
  );
  const directedPlay = (take: DirectedTake | undefined, meta: string, title: string) =>
    take ? (
      <PlayButton clip={{ src: audio(take.sha256), title, meta: `${fill(t.directedTake, { v: tag })} · ${meta}`, subtitle: take.text }}>
        {fill(t.directedTake, { v: tag })}
      </PlayButton>
    ) : null;
  const directionsPanel = (target: DirectionTarget, base: string, take: DirectedTake | undefined, original: string, picked: number | null) =>
    directing === target ? (
      <DirectionsPanel
        key={`${picked ?? "live"}|${base}`}
        design={design}
        target={target}
        base={base}
        directed={take}
        original={original}
        take={picked}
        gemini={keys.gemini}
        voices={holds && hasVoice && keys.elevenlabs}
        cost={lineCost}
        disabled={busy !== null}
        onVoiced={updateDesign}
        onClose={() => setDirecting(null)}
      />
    ) : null;

  /**
   * The finding goes in as an observation of how the version sounds, never as the note: "slower"
   * observed means the reviewer likely wants faster. Its opposite joins the note, to edit, as the wish.
   */
  const addToReview = (differences: JudgedDifference[], against: Against | null, position?: number) => {
    // Adding again after a retried judge answers must not repeat the findings and wishes already in.
    const fresh = differences.filter(
      (difference) => !observations.some((seen) => seen.by === difference.by && seen.note === difference.note && seen.against === (against ?? undefined) && seen.position === position),
    );
    if (fresh.length === 0) return;
    setObservations((current) => [
      ...current,
      ...fresh.map((difference) => ({
        by: difference.by,
        note: difference.note,
        ...(difference.fixes.length ? { fixes: difference.fixes } : {}),
        ...(against === null ? {} : { against }),
        ...(position === undefined ? {} : { position }),
      })),
    ]);
    const wishes = fresh.map((difference) => difference.wish).filter(Boolean);
    if (wishes.length) setNote((current) => [current.trim(), ...wishes].filter(Boolean).join("; "));
  };

  // Every judge the viewer has a key for, side by side; one failing leaves the other's answer.
  const judges = JUDGES.filter((judge) => keys[JUDGE_KEY[judge]]);
  // Not under `busy`: the judges can take minutes, and nothing else on the card waits on their answer.
  const [comparing, setComparing] = useState<ReadonlySet<string>>(new Set());
  const askJudges = async (step: string, body: Record<string, unknown>, keep: (by: Judge, answer: Answer) => void) => {
    setComparing((current) => new Set(current).add(step));
    setError(null);
    try {
      const job = start({ label: t.difference, slots: [slot.name] });
      const answers = await Promise.all(
        judges.map(async (by) => {
          let answer: Answer;
          try {
            answer = await send<{ difference: JudgedDifference }>(withLang(place, `/api/voices/design/${design.id}/difference`), { body: { ...body, by } });
          } catch (err) {
            answer = { error: `${JUDGE_NAME[by]}: ${errorText(err)}` };
          }
          keep(by, answer);
          return answer;
        }),
      );
      const failed = answers.flatMap((answer) => ("error" in answer ? [answer.error] : []));
      job.end(failed.length > 0 && failed.length === answers.length ? failed.join("\n") : undefined);
    } finally {
      setComparing((current) => {
        const next = new Set(current);
        next.delete(step);
        return next;
      });
    }
  };
  const asking = (): Partial<Record<Judge, Answer>> => Object.fromEntries(judges.map((judge) => [judge, { pending: true }]));
  const comparedTakes = (sha256: string, take: number | null) => `${sha256}|${take ?? "live"}`;
  const compare = (position: number, sha256: string, take: number | null) => {
    const takes = comparedTakes(sha256, take);
    setDifferences((current) => ({ ...current, [position]: { takes, answers: asking() } }));
    return askJudges(`difference-${position}|${takes}`, { position, ...(take === null ? {} : { take }) }, (by, answer) =>
      setDifferences((current) =>
        current[position]?.takes === takes ? { ...current, [position]: { takes, answers: { ...current[position].answers, [by]: answer } } } : current,
      ),
    );
  };
  const compareReference = (sha256: string) => {
    setReferenceDifference({ sha256, answers: asking() });
    return askJudges("difference-reference", { reference: true }, (by, answer) =>
      setReferenceDifference((current) => (current?.sha256 === sha256 ? { sha256, answers: { ...current.answers, [by]: answer } } : current)),
    );
  };
  const referenceAnswers = design.referenceSample && referenceDifference?.sha256 === design.referenceSample.sha256 ? referenceDifference.answers : null;

  // A slot has one public version: the one players heard before is not public any more.
  const show = () =>
    run("show", async () => {
      const { design: shown } = await send<{ design: Design }>(withLang(place, `/api/voices/design/${design.id}/show`), { body: {} });
      updateDesign(shown);
      for (const other of slot.designs) if (other.id !== shown.id && other.isPublic) updateDesign({ ...other, isPublic: false });
    });

  const mark = (key: string, value: ClipMark | undefined) =>
    setClips((current) => {
      const next = { ...current };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });

  const revisable = isRevisable(design);
  const revision = () => requestRevision(place, design, fill(t.geminiRevision, { v: tag }));
  const revise = () => run("revise", async () => setDraft(slot.name, await revision()), t.revise);
  // Only the holder can remix: the voice is in their account and the call spends from their key.
  const remixable = hasVoice && holds;
  const remixDraft = (from: Partial<Draft>) => ({
    prompt: design.prompt,
    previewText: design.previewText,
    analysisId: design.analysisId,
    ...from,
    from: tag,
    remix: { id: design.id, version: design.version },
  });
  /**
   * Gemini's revision, then straight to Voice Design or Voice Remix. If that second call fails, the
   * paid-for draft waits in the form; if it succeeds, a draft left open would revise the old version.
   */
  const fromReview = <D extends Draft>(what: string, label: string, step: string, toDraft: (revised: Draft) => D, make: (draft: D) => Promise<Design[]>) =>
    run(
      what,
      async () => {
        const draft = toDraft(await stage("Revision", revision));
        try {
          updateDesign(await stage(step, () => make(draft)));
          setDraft(slot.name, null);
        } catch (err) {
          setDraft(slot.name, draft);
          throw err;
        }
      },
      label,
    );
  const generate = () => fromReview("generate", t.generate, "Voice Design", (draft) => draft, (draft) => designFrom(place, slot.name, draft));
  const remixFromReview = () => fromReview("remix", t.remix, "Voice Remix", remixDraft, (draft) => remixFrom(place, draft, remixSettings));
  const bothFromReview = () =>
    fromReview("both", t.both, "Voice Design and Voice Remix", remixDraft, (draft) => designAndRemixFrom(place, draft, remixSettings));
  // What Gemini heard is left behind: it described the review this version came from, not the new one.
  const reroll = () =>
    run(
      "reroll",
      async () =>
        updateDesign(
          await designFrom(place, slot.name, {
            prompt: design.prompt,
            previewText: design.previewText,
            analysisId: design.analysisId,
            archetype: typeof design.analysis?.archetype === "string" ? design.analysis.archetype : undefined,
            from: tag,
          }),
        ),
      t.reroll,
    );
  const remixStart = typeof design.analysis?.remix_from === "number" ? design.analysis.remix_from : null;
  const previewName = (index: number) =>
    remixStart !== null && index >= remixStart ? fill(t.remixPreviewN, { n: index - remixStart + 1 }) : fill(t.previewN, { n: index + 1 });

  const adoptControl = !hasVoice ? null : !holds ? (
    last?.status === "good" ? <span className="vd-muted">{fill(t.adoptHolderOnly, { who: design.holderName ?? t.someone })}</span> : null
  ) : adopted ? (
    <span className="vd-tag vd-tag-state">{t.slotVoiceNow}</span>
  ) : (
    <InlineConfirm
      question={t.adoptConfirm}
      label={t.adopt}
      open={confirmAdopt}
      working={busy === "adopt"}
      disabled={busy !== null}
      onCancel={() => setConfirmAdopt(false)}
      onConfirm={() => void adopt()}
      Icon={UserCheck}
      extra={
        viewer.managesVoices ? (
          <label className="vd-muted">
            <input type="checkbox" checked={keepCurrent} onChange={(event) => setKeepCurrent(event.target.checked)} /> {t.adoptKeepCurrent}
          </label>
        ) : null
      }
      trigger={
        <button
          type="button"
          className={cn("bs-btn", next === "adopt" && "bs-btn-primary")}
          title={t.adoptTitle}
          disabled={busy !== null || !keys.elevenlabs}
          onClick={() => setConfirmAdopt(true)}
        >
          <UserCheck size={14} aria-hidden="true" />
          {t.adopt}
        </button>
      }
    />
  );

  return (
    <section className="vd-version" aria-label={fill(t.versionLabel, { slot: slot.name, v: design.version })}>
      <span className="sr-only" role="status">
        {busy || comparing.size > 0 ? t.busyStatus : ""}
      </span>
      <header className={cn("vd-version-head", folded && "vd-version-head-fold", !open && "vd-version-head-closed")} onClick={folded ? () => setOpen(!open) : undefined}>
        {folded ? (
          <button
            type="button"
            className="vd-fold-toggle"
            aria-expanded={open}
            aria-label={tag}
            onClick={(event) => {
              // The header toggles too; without this the press would toggle twice.
              event.stopPropagation();
              setOpen(!open);
            }}
          >
            <ChevronRight className="vd-chevron" size={16} aria-hidden="true" />
          </button>
        ) : null}
        <span className="vd-version-tag">{tag}</span>
        <StatusBadge doneness={last?.status ?? "pending"} />
        {design.isPublic ? (
          <span className="vd-tag vd-tag-state" title={t.publicTagTitle}>
            {t.publicTag}
          </span>
        ) : null}
        <span className="vd-muted">
          {fill(t.madeBy, { who: design.createdByName ?? t.someone, when: day(design.createdAt) })}
        </span>
        {design.voiceName ? (
          <span className="vd-muted" title={design.voiceName}>
            {design.voiceDeletedAt
              ? fill(t.voiceDeleted, { name: design.voiceName })
              : fill(t.voiceSavedIn, { who: holds ? t.yourAccount : fill(t.theirAccount, { who: design.holderName ?? t.someone }) })}
          </span>
        ) : null}
      </header>
      {open ? (
        <>

          <div className="vd-version-body">
            <div className="vd-prompt">
              {fromAccount ? <p className="vd-muted">{fill(t.pickedNote, { name: design.voiceName ?? "" })}</p> : null}
              {design.prompt ? (
                <>
                  <p className="bs-label">{t.promptLabel}</p>
                  <p className="bs-text">{design.prompt}</p>
                </>
              ) : null}
              {design.previewText ? (
                <>
                  <p className="bs-label vd-gap">{t.previewTextLabel}</p>
                  <p className="bs-text bs-text-en">{design.previewText}</p>
                </>
              ) : null}
              <Field label={t.archetypeLabel} value={design.analysis?.archetype} />
              <Field label={t.heardLabel} value={design.analysis?.revision_heard} />
              {typeof design.analysis?.remix_of === "number" ? (
                <Field label={fill(t.remixOf, { v: `v${design.analysis.remix_of}` })} value={design.analysis.remix_changes} />
              ) : null}
              <Field label={t.madeProblemLabel} value={design.analysis?.made_problem} />
              <Field label={t.designNoteLabel} value={design.note} />
            </div>

            <div className="vd-clips">
              <p className="bs-label">{t.previewsLabel}</p>
              {can && design.isPublic ? <p className="vd-muted">{t.lockedTitle}</p> : null}
              <ul className="vd-cliplist">
                <li className="vd-clip">
                  <ReferenceClip slot={slot} />
                </li>
                {previewLine ? (
                  <li className="vd-clip">
                    <PlayButton
                      clip={{ src: previewLine.src, title: previewLine.npcName, meta: `${t.liveTake} · ${previewLine.lineId}`, subtitle: design.previewText }}
                      live
                    >
                      {t.liveTake}
                    </PlayButton>
                    <span className="vd-muted vd-clip-wide">{previewLine.npcName}</span>
                  </li>
                ) : null}
                {design.previews.map((preview, index) => (
                  <li key={preview.sha256 + index} className="vd-clip">
                    <PlayButton
                      clip={{ src: audio(preview.sha256), title: `${slot.name} ${tag}`, meta: previewName(index), subtitle: design.previewText }}
                    >
                      {previewName(index)}
                    </PlayButton>
                    <span className="vd-clip-action">
                      {!can ? null : !hasVoice ? (
                        saveButton(index, next === "save" && (recommended ?? 0) === index, () => void save(index))
                      ) : holds && design.chosenPreview !== index ? (
                        <InlineConfirm
                          question={fill(t.replaceConfirm, { n: index + 1 })}
                          label={t.replaceVoice}
                          open={confirmReplace === index}
                          working={busy === `save-${index}`}
                          disabled={busy !== null}
                          onCancel={() => setConfirmReplace(null)}
                          onConfirm={async () => {
                            await save(index);
                            setConfirmReplace(null);
                          }}
                          trigger={saveButton(index, false, () => setConfirmReplace(index))}
                        />
                      ) : null}
                    </span>
                    <MeasureLine measures={preview.measures} />
                    <span className="vd-clip-tags">
                      {recommended === index && design.previews.length > 1 ? (
                        <span className="vd-tag" title={t.recommendedTitle}>
                          {t.recommended}
                        </span>
                      ) : null}
                      {design.chosenPreview === index && hasVoice ? (
                        <span className="vd-tag vd-tag-state" title={t.savedTitle}>
                          {t.saved}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
              {can && design.prompt && design.previewText ? (
                <div className="vd-step">
                  <button
                    type="button"
                    className="bs-btn vd-tip"
                    data-tip={fill(t.rerollTitle, { v: tag, credits: design.previewText.length * PREVIEWS_PER_DESIGN })}
                    disabled={busy !== null || !keys.elevenlabs}
                    onClick={() => void reroll()}
                  >
                    {busy === "reroll" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Dices size={14} aria-hidden="true" />}
                    {t.reroll}
                  </button>
                </div>
              ) : null}
              {/* Before a preview is saved, a version whose previews are all wrong can simply go. */}
              {can && newest && (design.voiceId === null || fromAccount) && design.showings.length === 0 && slot.designs[1] ? (
                <div className="vd-step">
                  <InlineConfirm
                    question={fill(t.backConfirm, { v: tag, previous: `v${slot.designs[1].version}` })}
                    label={fill(t.backDelete, { v: tag })}
                    open={confirmBack}
                    working={busy === "back"}
                    disabled={busy !== null || comparing.size > 0}
                    onCancel={() => setConfirmBack(false)}
                    onConfirm={() =>
                      void run("back", async () => {
                        await send(withLang(place, `/api/voices/design/${design.id}`), { method: "DELETE" });
                        removeDesign(design);
                      })
                    }
                    trigger={
                      <button type="button" className="bs-btn" title={t.backTitle} disabled={busy !== null || comparing.size > 0} onClick={() => setConfirmBack(true)}>
                        <Undo2 size={14} aria-hidden="true" />
                        {fill(t.back, { previous: `v${slot.designs[1].version}` })}
                      </button>
                    }
                  />
                </div>
              ) : null}
            </div>

            <div className="vd-samples">
              <p className="bs-label">{t.samplesLabel}</p>
              {can && design.samples.length > 0 ? <p className="vd-muted vd-marks-hint">{t.marksHint}</p> : null}
              {design.samples.length === 0 ? <p className="vd-muted">{hasVoice ? t.noSamples : t.saveFirst}</p> : null}
              <ul className="vd-cliplist">
                {design.samples.map((sample) => {
                  const now = live[sample.lineId];
                  // A pick of the live take is null, which `??` would swap for the default.
                  const take = Object.hasOwn(against, takeKey(sample)) ? against[takeKey(sample)] : (now?.original ?? null);
                  const answers = differences[sample.position]?.takes === comparedTakes(sample.sha256, take) ? differences[sample.position].answers : null;
                  const key = `sample:${sample.position}`;
                  return (
                    <li key={sample.position} className="vd-sample">
                      <div className="vd-sample-text">
                        <span className="vd-npc">{sample.npcName ?? sample.lineId}</span>
                        <p className="bs-text">{sample.text}</p>
                      </div>
                      <div className="vd-sample-play">
                        <div className="vd-sample-row">
                          <PlayButton clip={{ src: audio(sample.sha256), title: sample.npcName ?? slot.name, meta: `${tag} · ${sample.lineId}`, subtitle: sample.text }}>
                            {tag}
                          </PlayButton>
                          {directedPlay(sample.directed, sample.lineId, sample.npcName ?? slot.name)}
                          {now ? (
                            <CompareTake
                              lineId={sample.lineId}
                              live={now.src}
                              take={take}
                              title={sample.npcName ?? slot.name}
                              subtitle={sample.text}
                              canPick={can}
                              disabled={busy !== null}
                              onPick={(picked) => setAgainst((current) => ({ ...current, [takeKey(sample)]: picked }))}
                            />
                          ) : (
                            <span className="vd-muted">{t.noLiveTake}</span>
                          )}
                          {can ? <Marks line={sample.position + 1} value={clips[key]} onChange={(m) => mark(key, m)} disabled={busy !== null} /> : null}
                        </div>
                        {(now && can) || voicesLines ? (
                          <div className="vd-sample-row">
                            {now && can ? (
                              <DifferenceButton
                                title={judges.length > 0 ? t.differenceTitle : t.differenceNoKey}
                                working={comparing.has(`difference-${sample.position}|${comparedTakes(sample.sha256, take)}`)}
                                disabled={busy !== null || comparing.has(`difference-${sample.position}|${comparedTakes(sample.sha256, take)}`) || judges.length === 0}
                                onClick={() => void compare(sample.position, sample.sha256, take)}
                              />
                            ) : null}
                            {now && can ? directionsButton(sample.position) : null}
                            {/* A menu, not two icons: each choice spends credits, so it takes a second press and says how many. */}
                            {voicesLines ? (
                              <Popover open={lineMenu === sample.position} onOpenChange={(on) => setLineMenu(on ? sample.position : null)}>
                                <PopoverTrigger asChild>
                                  <button
                                    type="button"
                                    className="bs-btn vd-line-again"
                                    aria-label={fill(t.lineAgainFor, { n: sample.position + 1 })}
                                    disabled={busy !== null || !keys.elevenlabs}
                                  >
                                    {busy?.startsWith(`sample-${sample.position}-`) ? (
                                      <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                                    ) : (
                                      <RefreshCw size={14} aria-hidden="true" />
                                    )}
                                    {t.lineAgain}
                                  </button>
                                </PopoverTrigger>
                                <PopoverContent align="end" side="top" className="vd-more-menu">
                                  {(["same", "other"] as const).map((lines) => (
                                    <button
                                      key={lines}
                                      type="button"
                                      onClick={() => {
                                        setLineMenu(null);
                                        void voice(lines, sample.position);
                                      }}
                                    >
                                      {lines === "same" ? <RefreshCw size={14} aria-hidden="true" /> : <Shuffle size={14} aria-hidden="true" />}
                                      <span>
                                        {lines === "same" ? t.resampleLine : t.resampleLineOther}
                                        <span className="vd-menu-cost">{lineCost(sample.text)}</span>
                                      </span>
                                    </button>
                                  ))}
                                </PopoverContent>
                              </Popover>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      {answers ? (
                        <DifferencePanel
                          answers={answers}
                          version={tag}
                          against={takeLabel(t, take)}
                          can={can}
                          onAdd={(differences) => addToReview(differences, take, sample.position)}
                        />
                      ) : null}
                      {now ? directionsPanel(sample.position, sample.text, sample.directed, takeLabel(t, take), take) : null}
                    </li>
                  );
                })}
                {(slot.referenceText && hasVoice) || design.referenceSample ? (
                  <li className="vd-sample">
                    <div className="vd-sample-text">
                      <span className="vd-npc">{t.referenceLine}</span>
                      <p className="bs-text">{reference}</p>
                    </div>
                    <div className="vd-sample-play">
                      <div className="vd-sample-row">
                        {design.referenceSample ? (
                          <PlayButton
                            clip={{ src: audio(design.referenceSample.sha256), title: slot.name, meta: `${tag} · ${t.referenceLine}`, subtitle: design.referenceSample.text }}
                          >
                            {tag}
                          </PlayButton>
                        ) : null}
                        {directedPlay(design.referenceSample?.directed, t.referenceLine, slot.name)}
                        <ReferenceClip slot={slot} />
                      </div>
                      <div className="vd-sample-row">
                        {design.referenceSample && slot.reference && can ? (
                          <DifferenceButton
                            title={judges.length > 0 ? t.differenceReferenceTitle : t.differenceNoKey}
                            working={comparing.has("difference-reference")}
                            disabled={busy !== null || comparing.has("difference-reference") || judges.length === 0}
                            onClick={() => void compareReference(design.referenceSample!.sha256)}
                          />
                        ) : null}
                        {can && design.referenceSample && slot.reference ? directionsButton("reference") : null}
                      </div>
                      {voicesLines ? (
                        <div className="vd-sample-row">
                          <button type="button" className="bs-btn" disabled={busy !== null || !keys.elevenlabs} onClick={() => void voiceReference()}>
                            {busy === "reference" ? (
                              <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                            ) : design.referenceSample ? (
                              <RefreshCw size={14} aria-hidden="true" />
                            ) : (
                              <AudioLines size={14} aria-hidden="true" />
                            )}
                            {design.referenceSample ? t.referenceVoiceAgain : t.referenceVoice}
                          </button>
                          <span className="vd-cost">{lineCost(reference ?? "")}</span>
                        </div>
                      ) : null}
                    </div>
                    {slot.reference && design.referenceSample
                      ? directionsPanel("reference", design.referenceSample.text, design.referenceSample.directed, t.gameReference, null)
                      : null}
                    {referenceAnswers ? (
                      <DifferencePanel answers={referenceAnswers} version={tag} against={t.gameReference} can={can} onAdd={(differences) => addToReview(differences, "reference")} />
                    ) : null}
                  </li>
                ) : null}
              </ul>
              {can && hasVoice ? (
                <div className="vd-step vd-voice-lines">
                  <SampleSettingsDialog slot={slot.name} holds={holds} disabled={busy !== null} />
                  {holds ? (
                    <>
                      <input
                        className="vd-note-input vd-direction-input"
                        value={direction}
                        maxLength={200}
                        placeholder={t.sampleDirectionPlaceholder}
                        aria-label={t.sampleDirectionLabel}
                        title={t.sampleDirectionTitle}
                        disabled={busy !== null}
                        onChange={(event) => setDirection(event.target.value)}
                      />
                      <span className="vd-voice-go">
                        <span className={cn(again && "vd-split")}>
                          <button
                            type="button"
                            className={cn("bs-btn", next === "sample" && "bs-btn-primary")}
                            title={design.isPublic ? t.resampleShownTitle : undefined}
                            disabled={busy !== null || !keys.elevenlabs}
                            onClick={() => void voice("same")}
                          >
                            <SampleIcon size={14} className={busy === "sample" ? "animate-spin" : undefined} aria-hidden="true" />
                            {again ? t.resample : t.sample}
                          </button>
                          {again ? (
                            <Popover open={linesMenuOpen} onOpenChange={setLinesMenuOpen}>
                              <PopoverTrigger asChild>
                                <button type="button" className="bs-btn" aria-label={t.resampleMore} title={t.resampleMore} disabled={busy !== null || !keys.elevenlabs}>
                                  <ChevronDown size={14} aria-hidden="true" />
                                </button>
                              </PopoverTrigger>
                              <PopoverContent align="start" side="top" className="vd-more-menu">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setLinesMenuOpen(false);
                                    void voice("other");
                                  }}
                                >
                                  <Shuffle size={14} aria-hidden="true" />
                                  {t.resampleOther}
                                </button>
                              </PopoverContent>
                            </Popover>
                          ) : null}
                        </span>
                        <span className="vd-cost">{fill(slotSettings ? t.sampleCostOwn : t.sampleCost, { credits: Math.round(sampleChars * rate), model })}</span>
                      </span>
                    </>
                  ) : (
                    <span className="vd-muted">{fill(t.holderOnly, { who: design.holderName ?? t.someone })}</span>
                  )}
                </div>
              ) : null}
              {can && design.samples.length > 0 ? (
                <div className="vd-step">
                  <button
                    type="button"
                    className={cn("bs-btn", next === "show" && "bs-btn-primary")}
                    title={t.showToPlayersTitle}
                    disabled={busy !== null}
                    onClick={() => void show()}
                  >
                    {busy === "show" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
                    {design.isPublic ? t.showingAgain : t.showToPlayers}
                  </button>
                  {design.playersHearOlderLines ? <span className="vd-cost">{t.playersHearOlder}</span> : null}
                </div>
              ) : null}
            </div>
          </div>

          {design.reviews.length > 0 ? (
            <ol className="vd-reviews" aria-label={t.reviewsLabel}>
              {/* The newest verdict decides the status, so it leads; the ones before it wait behind a toggle. */}
              {design.reviews
                .slice()
                .reverse()
                .slice(0, earlierOpen ? undefined : 1)
                .map((review) => (
                <li key={review.id} className="vd-review">
                  <StatusBadge doneness={review.status} />
                  <span className="vd-muted">
                    {fill(t.reviewedBy, { who: review.createdByName ?? t.someone, when: day(review.createdAt) })}
                    {review.bestPreview !== null ? ` · ${fill(t.bestWas, { name: previewName(review.bestPreview) })}` : ""}
                  </span>
                  {review.note ? <span className="vd-review-note">{review.note}</span> : null}
                  {review.observations.length > 0 ? <Observations items={review.observations} version={tag} /> : null}
                  {review.players.length > 0 ? (
                    <ul className="vd-review-players" aria-label={t.pickedNotesLabel}>
                      {review.players.map((pick, index) => (
                        <li key={index}>
                          {isTheme(pick) ? (
                            <span className="vd-theme-name">{pick.theme}</span>
                          ) : (
                            <span className="vd-tag" data-verdict={pick.verdict}>
                              {verdictLabel[pick.verdict]}
                            </span>
                          )}{" "}
                          {pick.note}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {can ? (
                    <InlineConfirm
                      question={t.removeReviewConfirm}
                      label={t.removeReview}
                      open={removing === review.id}
                      working={busy === "unreview"}
                      disabled={busy !== null}
                      onCancel={() => setRemoving(null)}
                      onConfirm={async () => {
                        await act("unreview", `/api/voices/design/${design.id}/reviews/${review.id}`, { method: "DELETE" });
                        setRemoving(null);
                      }}
                      trigger={
                        <button
                          type="button"
                          className="vd-mark vd-review-remove"
                          title={t.removeReviewTitle}
                          disabled={busy !== null}
                          onClick={() => setRemoving(review.id)}
                        >
                          <X size={14} aria-hidden="true" />
                          <span className="sr-only">{t.removeReviewTitle}</span>
                        </button>
                      }
                    />
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
          {design.reviews.length > 1 ? (
            <button type="button" className="bs-btn bs-btn-text vd-earlier" aria-expanded={earlierOpen} onClick={() => setEarlierOpen(!earlierOpen)}>
              {earlierOpen ? t.hideEarlierVerdicts : fill(t.earlierVerdicts, { n: design.reviews.length - 1 })}
            </button>
          ) : null}

          <FeedbackResults
            design={design}
            can={can}
            disabled={busy !== null}
            onHide={(showingId, voter) => void act("hide", `/api/voices/design/${design.id}/feedback`, { method: "DELETE", body: { showingId, voter } })}
            picked={picked}
            onPick={(key, on) =>
              setPicked((current) => {
                const next = new Set(current);
                if (on) next.add(key);
                else next.delete(key);
                return next;
              })
            }
            summarising={busy === "summarise"}
            onSummarise={() => void act("summarise", `/api/voices/design/${design.id}/feedback/summary`, {}, t.summarise)}
          />

          {can ? (
            <div className="vd-review-form">
              {observations.length > 0 ? (
                <Observations
                  items={observations}
                  version={tag}
                  onRemove={(index) => setObservations((current) => current.filter((_, i) => i !== index))}
                  onKeep={(index, fix, keep) =>
                    setObservations((current) => current.map((seen, i) => (i === index ? keepFix(seen, fix, keep) : seen)))
                  }
                />
              ) : null}
              <div className="vd-verdict-row">
                <input
                  className="vd-note-input"
                  value={note}
                  maxLength={2000}
                  placeholder={t.notePlaceholder}
                  aria-label={t.noteLabel}
                  onChange={(event) => setNote(event.target.value)}
                />
                <div className="vd-verdict-actions" title={design.reviews.length > 0 ? t.addReviewTitle : undefined}>
                  {(["good", "needs-work"] as const).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className="bs-btn vd-verdict-option"
                      data-status={value}
                      disabled={busy !== null || (value === "needs-work" && !hasReason)}
                      onClick={async () => {
                        const themes = { summary: design.feedbackSummary?.createdAt, indexes: pickedThemeIndexes };
                        const ok = await act(`review-${value}`, `/api/voices/design/${design.id}/reviews`, {
                          body: { status: value, note, clips, players: pickedPlayers, themes, observations: observations.map(toSend) },
                        });
                        if (ok) {
                          setNote("");
                          setPicked(new Set());
                          setObservations([]);
                        }
                      }}
                    >
                      {busy === `review-${value}` ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                      {value === "good" ? t.statusGood : t.statusNeedsWork}
                    </button>
                  ))}
                </div>
              </div>
              {pending ? (
                <p className="vd-muted vd-unsaved">
                  {t.unsavedLead} {unsaved.join(" · ")}
                </p>
              ) : null}
              {hasReason ? null : <p className="vd-muted vd-unsaved">{t.needsWorkHint}</p>}
            </div>
          ) : null}

          {can ? (
            <div className="vd-version-foot">
              {newest && revisable ? (
                <button
                  type="button"
                  className={cn("bs-btn", next === "revise" && "bs-btn-primary")}
                  title={t.generateCost}
                  disabled={busy !== null || !keys.gemini || !keys.elevenlabs}
                  onClick={() => void generate()}
                >
                  {busy === "generate" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />}
                  {busy === "generate" ? t.generating : t.generate}
                </button>
              ) : null}
              {newest && revisable && remixable ? (
                <span className="vd-split">
                  <button
                    type="button"
                    className="bs-btn"
                    title={t.remixCost}
                    disabled={busy !== null || !keys.gemini || !keys.elevenlabs}
                    onClick={() => void remixFromReview()}
                  >
                    {busy === "remix" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Blend size={14} aria-hidden="true" />}
                    {busy === "remix" ? t.remixing : t.remix}
                  </button>
                  <Popover>
                    <PopoverTrigger asChild>
                      <button type="button" className="bs-btn" aria-label={t.remixSettings} title={t.remixSettings}>
                        <SlidersHorizontal size={14} aria-hidden="true" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="start" side="top" className="vd-pop">
                      <RemixSettingsFields />
                    </PopoverContent>
                  </Popover>
                </span>
              ) : null}
              {newest && revisable && remixable ? (
                <button
                  type="button"
                  className="bs-btn"
                  title={t.bothCost}
                  disabled={busy !== null || !keys.gemini || !keys.elevenlabs}
                  onClick={() => void bothFromReview()}
                >
                  {busy === "both" ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <>
                      <Wand2 size={14} aria-hidden="true" />
                      <Blend size={14} aria-hidden="true" />
                    </>
                  )}
                  {busy === "both" ? t.bothWorking : t.both}
                </button>
              ) : null}
              <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                <PopoverTrigger asChild>
                  <button type="button" className="bs-btn bs-btn-text" aria-label={t.moreActions} title={t.moreActions}>
                    {busy === "revise" ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <MoreHorizontal size={16} aria-hidden="true" />}
                  </button>
                </PopoverTrigger>
                <PopoverContent align="start" side="top" className="vd-more-menu">
                  {newest && revisable ? (
                    <button
                      type="button"
                      title={t.reviseCost}
                      disabled={busy !== null || !keys.gemini}
                      onClick={() => {
                        setMenuOpen(false);
                        void revise();
                      }}
                    >
                      <Sparkles size={14} aria-hidden="true" />
                      {t.revise}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    title={t.branchTitle}
                    onClick={() => {
                      setMenuOpen(false);
                      setDraft(slot.name, { prompt: design.prompt, previewText: design.previewText, analysisId: design.analysisId, from: tag });
                    }}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    {fill(t.branch, { v: tag })}
                  </button>
                  {remixable ? (
                    <button
                      type="button"
                      title={t.remixByHandTitle}
                      onClick={() => {
                        setMenuOpen(false);
                        setDraft(slot.name, remixDraft({ changes: "" }));
                      }}
                    >
                      <Blend size={14} aria-hidden="true" />
                      {fill(t.remixByHand, { v: tag })}
                    </button>
                  ) : null}
                </PopoverContent>
              </Popover>
              {adoptControl}
              {hasVoice && holds && !fromAccount && !adopted ? (
                <span className="vd-push">
                  <InlineConfirm
                    question={t.deleteConfirm}
                    label={t.deleteVoice}
                    open={confirmDelete}
                    working={busy === "delete"}
                    disabled={busy !== null}
                    onCancel={() => setConfirmDelete(false)}
                    onConfirm={async () => {
                      await act("delete", `/api/voices/design/${design.id}/voice`, { method: "DELETE" });
                      setConfirmDelete(false);
                    }}
                    trigger={
                      <button type="button" className="bs-btn bs-btn-danger" title={t.deleteTitle} onClick={() => setConfirmDelete(true)}>
                        <Trash2 size={14} aria-hidden="true" />
                        {t.deleteVoice}
                      </button>
                    }
                  />
                </span>
              ) : null}
            </div>
          ) : null}

          {error ? <ErrorText message={error} /> : null}
        </>
      ) : null}
    </section>
  );
}
