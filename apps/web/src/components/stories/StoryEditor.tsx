"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import ApiKeyRequiredDialog from "@/components/ApiKeyRequiredDialog";
import { usePlace } from "@/components/LangProvider";
import Link from "@/components/LocaleLink";
import RegenerateDialog from "@/components/RegenerateDialog";
import RegenerationPanel from "@/components/RegenerationPanel";
import { useCan } from "@/components/useCan";
import { useSounding } from "@/components/useSounding";
import { stopQueue } from "@/lib/generation/client";
import { localeHref, withLang } from "@/lib/lang";
import { isStoryId } from "@/lib/stories/naming";
import type { Clip, Problem } from "@/lib/stories/types";
import { validateStory } from "@/lib/stories/validate";
import { cn } from "@/lib/utils";

import { AboutEditor } from "./AboutEditor";
import { callStories, type Failure, type StoryAnswer } from "./client";
import { draftOf, inputOf, settled, slugOf, type Draft } from "./draft";
import { HistoryDialog } from "./HistoryDialog";
import { PartsEditor } from "./PartsEditor";
import { StoryAudioBar } from "./StoryAudioBar";
import { useLeaveGuard } from "./useLeaveGuard";
import { useStoryAudio } from "./useStoryAudio";

const same = (a: Draft, b: Draft) => JSON.stringify(inputOf(a)) === JSON.stringify(inputOf(b));

/** A new story's first save, for the page of its own that takes over from this one. */
let firstSave: { id: string; warnings: Problem[] } | null = null;

/**
 * `initial` is null for a new story, which gets its address with its first save. `ai`: whether the
 * team worked in may use AI tools; a voice actor team voices nothing here.
 */
export function StoryEditor({ initial, zones, ai }: { initial: StoryAnswer | null; zones: [name: string, id: number][]; ai: boolean }) {
  const place = usePlace();
  const router = useRouter();
  const may = useCan();
  const mayEdit = may("text");

  const [stored, setStored] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(initial?.story ?? null));
  const [clean, setClean] = useState(draft);
  const [typedId, setTypedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [carried] = useState(() => (firstSave?.id === initial?.id ? firstSave : null));
  const [saved, setSaved] = useState(carried !== null);
  const [warnings, setWarnings] = useState<Problem[]>(carried?.warnings ?? []);
  // From a new story's first save until its own page replaces this one, which starts from what was saved.
  const [moving, setMoving] = useState(false);
  const [history, setHistory] = useState(false);

  const id = stored?.id ?? typedId ?? slugOf(draft.title);
  const archived = stored?.archivedAt != null;
  const readOnly = !mayEdit || archived;
  const mayVoice = ai && may("regenerate") && !archived;
  const unsaved = !readOnly && !same(draft, clean);
  useLeaveGuard(!moving && (unsaved || saving));

  // An archived story has no clips, which the version alone would not say.
  const audio = useStoryAudio(archived ? null : (stored?.id ?? null), stored?.version ?? 0, mayVoice);
  const player = useRef<HTMLAudioElement>(null);
  const { sounding, events } = useSounding();
  const [playing, setPlaying] = useState<string | null>(null);
  const play = (clip: Clip) => {
    const element = player.current!;
    if (sounding && playing === clip.id) return element.pause();
    setPlaying(clip.id);
    // The version, since a new take has the same name and the browser would play the old one again.
    element.src = withLang(place, `/api/stories/audio/${clip.file}.mp3?v=${clip.version}`);
    void element.play().catch(() => {});
  };

  const zoneIds = useMemo(() => new Map(zones), [zones]);
  const zoneNames = useMemo(() => new Map(zones.map(([name, zone]) => [zone, name])), [zones]);
  const own = useMemo((): Problem[] => {
    if (!tried) return [];
    const valid = validateStory(inputOf(draft), id, zoneIds);
    return valid.ok ? [] : valid.problems;
  }, [draft, id, tried, zoneIds]);
  // The server's apply to the text it was sent, so an edit clears them.
  const problems = own.length > 0 ? own : (failure?.problems ?? []);
  const badId = !stored && tried && !isStoryId(id);

  // A path that ends in [ stands for every item of that list.
  const problemsAt = (path: string) => {
    const here = problems.filter((problem) => (path.endsWith("[") ? problem.path.startsWith(path) : problem.path === path));
    const notes = warnings.filter((warning) => warning.path === path);
    if (here.length + notes.length === 0) return null;
    return (
      <p className={cn("mt-1 text-xs", here.length > 0 ? "text-destructive" : "text-amber-300")}>
        {(here.length > 0 ? here : notes).map((problem) => problem.message).join("; ")}
      </p>
    );
  };

  useEffect(() => {
    if (initial) firstSave = null;
  }, [initial]);

  // The lines are not on the page yet when the browser looks for the address's anchor.
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current) return;
    jumped.current = true;
    const line = document.getElementById(window.location.hash.slice(1));
    line?.scrollIntoView({ block: "center" });
  }, []);

  function edit(change: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...change }));
    setFailure(null);
    setSaved(false);
    setWarnings([]);
  }

  function take(answer: StoryAnswer, next: Draft) {
    setStored(answer);
    setDraft(next);
    setClean(next);
    setFailure(null);
    setTried(false);
    setSaved(false);
    setWarnings(answer.warnings ?? []);
    // The list and this page's props are cached by the router until it is told.
    router.refresh();
  }

  async function save() {
    setTried(true);
    setSaved(false);
    setFailure(null);
    const story = inputOf(draft);
    if (!isStoryId(id) || !validateStory(story, id, zoneIds).ok) return;
    setSaving(true);
    const answer = await callStories<StoryAnswer>(place, id, "PUT", {
      story,
      expectedVersion: stored?.version ?? null,
      note: note.trim() || null,
    });
    setSaving(false);
    if (!answer.ok) return setFailure(answer);
    if (!stored) {
      firstSave = { id, warnings: answer.data.warnings ?? [] };
      setMoving(true);
      router.replace(localeHref(place, `/stories/${id}`));
      return;
    }
    take(answer.data, settled(draft, answer.data.story));
    setNote("");
    setSaved(true);
  }

  async function loadCurrent() {
    setSaving(true);
    const answer = await callStories<StoryAnswer>(place, id);
    setSaving(false);
    if (answer.ok) take(answer.data, draftOf(answer.data.story));
    else setFailure(answer);
  }

  async function archive(value: boolean) {
    if (value && !window.confirm("Archive this story? It leaves the list and cannot be edited until it is unarchived.")) return;
    setSaving(true);
    const answer = await callStories(place, `${id}/archive`, "POST", { archived: value });
    if (answer.ok) return loadCurrent();
    setSaving(false);
    setFailure(answer);
  }

  const locked = saving || moving || readOnly;
  // Not on a new story, where the id is taken: loading that one would drop the text for another tale.
  const newer = failure?.status === 409 && stored && failure.currentVersion !== stored.version ? failure.currentVersion : null;

  // At the top to be found, and again beside the lines, a long way down.
  const audioBar = stored && !archived && <StoryAudioBar audio={audio} mayVoice={mayVoice} unsaved={unsaved} title={stored.story.title} />;

  return (
    <div className="bs-wide">
      <div className="grid gap-4 pt-5">
        <div className="flex flex-wrap items-center gap-2">
          <Link className="bs-btn bs-btn-text" href="/stories">
            All stories
          </Link>
          {stored && (
            <>
              <span className="text-muted-foreground text-sm">
                <code>{stored.id}</code>, version {stored.version}
              </span>
              <span className="ml-auto flex gap-2">
                <button type="button" className="bs-btn" onClick={() => setHistory(true)}>
                  Versions
                </button>
                {mayEdit && (
                  <button
                    type="button"
                    className={archived ? "bs-btn" : "bs-btn bs-btn-danger"}
                    disabled={saving || unsaved}
                    title={unsaved ? "Save your changes first" : undefined}
                    onClick={() => void archive(!archived)}
                  >
                    {archived ? "Unarchive" : "Archive"}
                  </button>
                )}
              </span>
            </>
          )}
        </div>

        {archived && <p className="bs-panel p-4 text-sm">This story is archived. Unarchive it to edit it.</p>}
        {!mayEdit && <p className="text-muted-foreground text-sm">Editing needs the text permission in English.</p>}

        {audioBar}
        <fieldset disabled={locked} className="grid min-w-0 gap-4">
          <AboutEditor draft={draft} zones={zoneNames} problemsAt={problemsAt} onChange={edit}>
            {!stored && (
              <div>
                <label className="cat-field">
                  <span className="cat-field-label">Id</span>
                  <input
                    className="cat-select font-mono"
                    value={id}
                    onChange={(event) => {
                      setTypedId(event.target.value);
                      setFailure(null);
                    }}
                  />
                </label>
                <p className="text-muted-foreground mt-1 text-xs">The story&apos;s address and its audio&apos;s name. It cannot change after the first save.</p>
                {badId && (
                  <p className="text-destructive mt-1 text-xs">Use lowercase words joined by dashes, at most 64 characters. A few words, such as new and audio, are taken by the site.</p>
                )}
              </div>
            )}
          </AboutEditor>
        </fieldset>
        {audioBar}
        <PartsEditor
          parts={draft.parts}
          problemsAt={problemsAt}
          disabled={locked}
          voicing={{ audio, mayVoice, unsaved, playing: sounding ? playing : null, onPlay: play }}
          onChange={(parts) => edit({ parts })}
        />

        {/* One stack, so the queue never covers Save. */}
        <div className="sticky bottom-4 z-10 grid gap-2">
          {mayVoice && (
            <RegenerationPanel queue={audio.queue} note={audio.note} onStop={() => void stopQueue(place)} onDismiss={audio.dropNote} />
          )}
          {!readOnly && (
            <div className="bs-panel flex flex-wrap items-center gap-3 p-3 shadow-lg">
              <button type="button" className="bs-btn bs-btn-primary" disabled={saving || moving || (!unsaved && stored !== null)} onClick={() => void save()}>
                {saving ? "Saving…" : "Save"}
              </button>
              <input
                className="cat-select max-w-sm flex-1"
                aria-label="Note for this version"
                placeholder="Note for this version (optional)"
                value={note}
                disabled={saving}
                onChange={(event) => setNote(event.target.value)}
              />
              <span role="status" className="text-muted-foreground text-sm">
                {moving ? "Saved" : saved && !unsaved ? `Saved as version ${stored?.version}` : unsaved ? "Unsaved changes" : ""}
              </span>
              {problems.length > 0 || badId ? (
                <span role="alert" className="text-destructive text-sm">
                  Not saved: fix what is marked in red.
                </span>
              ) : null}
              {failure && !failure.problems && (
                <span role="alert" className="text-destructive text-sm">
                  {newer
                    ? `Somebody saved version ${newer} while you were editing. Your text is still here, unsaved.`
                    : !stored && failure.status === 409
                      ? `A story with the id ${id} exists already. Choose another id.`
                      : failure.error}
                </span>
              )}
              {newer && (
                <button
                  type="button"
                  className="bs-btn bs-btn-danger"
                  onClick={() => window.confirm("Drop your changes and load the newer version?") && void loadCurrent()}
                >
                  Drop mine, load version {newer}
                </button>
              )}
            </div>
          )}
        </div>
        {readOnly && failure && (
          <p role="alert" className="text-destructive text-sm">
            {failure.error}
          </p>
        )}

        <div {...events}>
          <audio ref={player} className="hidden" />
        </div>
        <RegenerateDialog pending={audio.quote} status={audio.status} onConfirm={() => void audio.start()} onCancel={audio.forget} />
        <ApiKeyRequiredDialog message={audio.keyRequired} onClose={audio.dropKeyRequired} />
        {history && stored && (
          <HistoryDialog
            id={stored.id}
            blocked={
              !mayEdit
                ? "Restoring needs the text permission in English."
                : archived
                  ? "Unarchive the story to restore a version."
                  : unsaved
                    ? "Save or undo your changes to restore a version."
                    : null
            }
            onRestored={(answer) => {
              take(answer, draftOf(answer.story));
              setHistory(false);
            }}
            onClose={() => setHistory(false)}
          />
        )}
      </div>
    </div>
  );
}
