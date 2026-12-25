"use client";

import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Loader2, Search, Wand2 } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useTransition } from "react";

import AudioPlayer from "@/components/AudioPlayer";
import { useLang, usePlace } from "@/components/LangProvider";
import Link from "@/components/LocaleLink";
import { Toaster } from "@/components/ui/toast";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import { DONENESS, donenessOf, isRevisable, onPage, type Doneness, PLAYERS_SAY, playersSay, type PlayersSay, type SlotGroup } from "@/lib/voice-design/groups";
import { parseRemixSettings, PREVIEWS_PER_DESIGN, REMIX_DEFAULTS, type RemixSettings } from "@/lib/voice-design/limits";
import type { Design, LiveSample } from "@/lib/voice-design/types";
import type { VoiceOffer } from "@/lib/voice-offers/store";

import { ActivityContext, errorText, useJobs } from "./activity";
import DeleteOlder, { olderVoices } from "./DeleteOlder";
import ImportForm from "./ImportForm";
import InlineConfirm from "./InlineConfirm";
import SlotRow from "./SlotRow";
import VoiceIndex, { raceAnchor } from "./VoiceIndex";
import { donenessLabels } from "./StatusBadge";
import { keepStored, local, readStored } from "./stored";
import type { PricedSettings } from "@/lib/voice-design/sample-settings";

import { designFrom, PlayerContext, requestRevision, WorkbenchContext, type Draft, type Playing, type Workbench as WorkbenchState } from "./context";


export type SlotView = {
  name: string;
  lineCount: number;
  npcs: string[];
  /** Where the slot's game clip plays, or null when it has none on the site. */
  reference: string | null;
  /** What is said in the reference clip: its fish.audio transcript, or null without one. */
  referenceText: string | null;
  /** The slot's accent direction from the voices page, as typed there; empty without one. */
  direction: string;
  candidates: string[];
  /** The slot's lines that preview texts were taken from, by text. */
  previewLines: Record<string, { lineId: string; npcName: string; src: string }>;
  /** Characters of the default sample lines, for the cost before Sample is pressed. */
  sampleChars: number;
  /** Newest version first. */
  designs: Design[];
  /** Players' own voices waiting for an answer, newest first. */
  offers: VoiceOffer[];
  /** The viewer's own: another member's pointer does not voice their lines. */
  pointedVoiceId: string | null;
  /** Sent without what a folded slot does not show; the rest comes when it opens. */
  partial?: boolean;
};

export type GroupView = SlotGroup & { slots: SlotView[] };


type Filter = "all" | Doneness;

const isFilter = (value: string | undefined): value is Filter => value === "all" || DONENESS.includes(value as Doneness);

type PlayersFilter = "all" | PlayersSay;

const isPlayersFilter = (value: string | undefined): value is PlayersFilter =>
  value === "all" || PLAYERS_SAY.includes(value as PlayersSay);

const REMIX_KEY = "spoken.voiceDesign.remix";
/** Per language: the slots are a language's own. */
const foldsKey = (lang: string) => `spoken.voiceDesign.folds.${lang}`;
const raceFoldsKey = (lang: string) => `spoken.voiceDesign.races.${lang}`;

const toNeedle = (text: string) => text.trim().toLowerCase();

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The game's name for a race where the site has one; a creature type without one reads as its key. */
const named = (names: Record<string, string>, key: string) => names[key] ?? capital(key);

/** What a search matches: the slot's name and who uses it, and the prompt and notes of each version on the page. */
function joined(slot: SlotView): string {
  return [
    slot.name,
    ...slot.npcs,
    ...onPage(slot.designs).flatMap((design) => [design.prompt, design.previewText, ...design.reviews.map((review) => review.note)]),
  ]
    .join("\n")
    .toLowerCase();
}

type Narrowing = { filter: Filter; players: PlayersFilter; offered: boolean; needle: string };

/**
 * A slot's search text, built once per slot object: an edit replaces only the slot it touches, so
 * the rest keep theirs, and a keystroke rebuilds none.
 */
const searchText = new WeakMap<SlotView, string>();
function haystack(slot: SlotView): string {
  let text = searchText.get(slot);
  if (text === undefined) searchText.set(slot, (text = joined(slot)));
  return text;
}

function matches(slot: SlotView, { filter, players, offered, needle }: Narrowing): boolean {
  return (
    (filter === "all" || donenessOf(slot.designs[0] ?? null) === filter) &&
    (players === "all" || playersSay(slot.designs) === players) &&
    (!offered || slot.offers.length > 0) &&
    (!needle || haystack(slot).includes(needle))
  );
}

/** The slots a narrowing picks, decided when it is chosen. */
const picked = (groups: GroupView[], narrowing: Narrowing) =>
  new Set(groups.flatMap((group) => group.slots).filter((slot) => matches(slot, narrowing)).map((slot) => slot.name));

const doneness = (slot: SlotView): Doneness => donenessOf(slot.designs[0] ?? null);

const NO_FOLDS: Record<string, boolean> = {};

/** True is folded; a name not in it takes the caller's default. */
function useStoredFolds(key: string) {
  const [folds, setFolds] = useState<Record<string, boolean>>(NO_FOLDS);
  // Read after mount, so the server's render matches the first client one.
  useEffect(() => {
    const stored = readStored(local, key);
    setFolds(stored && typeof stored === "object" ? Object.fromEntries(Object.entries(stored).filter(([, folded]) => typeof folded === "boolean")) : NO_FOLDS);
  }, [key]);
  const fold = useCallback(
    (names: string[], folded: boolean) =>
      setFolds((current) => {
        const next = { ...current, ...Object.fromEntries(names.map((name) => [name, folded])) };
        keepStored(local, key, next);
        return next;
      }),
    [key],
  );
  return [folds, fold] as const;
}

/** Drawn again only when its own slot or fold changes, not on every keystroke or play elsewhere. */
const Slot = memo(SlotRow);

/** Ordered as the index lists them, so jumping from it lands where expected. */
function RaceBlock({
  race,
  name,
  slots,
  open,
  toggleRace,
  isFolded,
  toggleSlot,
}: {
  race: string;
  name: string;
  slots: SlotView[];
  open: boolean;
  toggleRace: (race: string, fold: boolean) => void;
  isFolded: (slot: SlotView) => boolean;
  toggleSlot: (slot: string, fold: boolean) => void;
}) {
  const t = useUiText().voiceDesign;
  const states = slots.map(doneness);
  const status = donenessLabels(t);
  // Worded like the filter chips, label then count, so no language needs a plural form.
  const counts = DONENESS.map((state) => [state, states.filter((s) => s === state).length] as const).filter(([, n]) => n > 0);
  return (
    <section className="vd-race" aria-labelledby={`${raceAnchor(race)}-title`}>
      <div id={raceAnchor(race)} className="vd-race-head">
        <h2 id={`${raceAnchor(race)}-title`} className="vd-race-title">
          <button type="button" className="vd-race-toggle" aria-expanded={open} onClick={() => toggleRace(race, open)}>
            <ChevronRight className="vd-chevron" size={16} aria-hidden="true" />
            {name}
          </button>
        </h2>
        <span className="vd-race-counts">{counts.map(([state, n]) => `${status[state]} ${n}`).join(" · ")}</span>
      </div>
      {open ? (
        <div className="vd-race-slots">
          {slots.map((slot) => (
            <Slot key={slot.name} slot={slot} doneness={doneness(slot)} open={!isFolded(slot)} onToggle={toggleSlot} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

type WorkbenchProps = {
  groups: GroupView[];
  live: Record<string, LiveSample>;
  viewer: WorkbenchState["viewer"];
  keys: WorkbenchState["keys"];
  own: WorkbenchState["own"];
  sampleSettings: WorkbenchState["sampleSettings"];
  /** From the URL, so a reload or a shared link keeps what was being looked at. */
  initialFilter?: string;
  initialQuery?: string;
  initialPlayers?: string;
  initialOffered?: boolean;
};

export default function Workbench(props: WorkbenchProps) {
  return (
    <Toaster>
      <Bench {...props} />
    </Toaster>
  );
}

function Bench({
  groups: initialGroups,
  live: initialLive,
  viewer,
  keys,
  own,
  sampleSettings: initialSampleSettings,
  initialFilter,
  initialQuery,
  initialPlayers,
  initialOffered = false,
}: WorkbenchProps) {
  const ui = useUiText();
  const t = ui.voiceDesign;
  const lang = useLang();
  const place = usePlace();
  const [groups, setGroups] = useState(initialGroups);
  const [live, setLive] = useState(initialLive);
  const [sampleSettings, setSampleSettings] = useState(initialSampleSettings);
  const [filter, setFilter] = useState<Filter>(isFilter(initialFilter) ? initialFilter : "all");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [players, setPlayers] = useState<PlayersFilter>(isPlayersFilter(initialPlayers) ? initialPlayers : "all");
  const [offered, setOffered] = useState(initialOffered);
  // Chosen once per filter or search: a slot reviewed or given a new version stays put, rather than
  // vanishing from under the hand that changed it.
  const needle = toNeedle(query);
  const [kept, setKept] = useState(() => picked(initialGroups, { filter, players, offered, needle }));
  // The list follows a keystroke when the browser has time; the field itself never waits for it.
  const [, startTransition] = useTransition();
  // One path for the chips, the search and Clear, so the list and the address always agree.
  const applyNarrowing = (change: { filter?: Filter; players?: PlayersFilter; offered?: boolean; query?: string }) => {
    const next = { filter, players, offered, query, ...change };
    setFilter(next.filter);
    setPlayers(next.players);
    setOffered(next.offered);
    setQuery(next.query);
    startTransition(() => setKept(picked(groups, { ...next, needle: toNeedle(next.query) })));
    // Written without a navigation: a navigation would re-render the page, which reads the whole corpus.
    const url = new URL(window.location.href);
    for (const [name, value, unset] of [["status", next.filter, "all"], ["players", next.players, "all"], ["offers", next.offered ? "1" : "", ""]] as const) {
      if (value === unset) url.searchParams.delete(name);
      else url.searchParams.set(name, value);
    }
    window.history.replaceState(null, "", url);
  };
  // The search reaches the address once typing pauses: browsers throttle a history write per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      const url = new URL(window.location.href);
      if (query) url.searchParams.set("q", query);
      else url.searchParams.delete("q");
      if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [folds, foldSlots] = useStoredFolds(foldsKey(lang));
  const toggleSlot = useCallback((slot: string, fold: boolean) => foldSlots([slot], fold), [foldSlots]);
  const openSlot = useCallback((slot: string) => foldSlots([slot], false), [foldSlots]);
  const [raceFolds, foldRaces] = useStoredFolds(raceFoldsKey(lang));
  const { running, activity } = useJobs();
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [remixSettings, setRemixSettings] = useState<RemixSettings>(REMIX_DEFAULTS);
  // Kept per browser, so a setting that worked carries to the next session; read after mount so
  // the server's render matches the first client one.
  useEffect(() => {
    // A value this release cannot read leaves the defaults standing.
    const kept = parseRemixSettings(readStored(local, REMIX_KEY));
    if (typeof kept !== "string") setRemixSettings({ ...REMIX_DEFAULTS, ...Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== null)) });
  }, []);
  const keepRemixSettings = useCallback((settings: RemixSettings) => {
    setRemixSettings(settings);
    keepStored(local, REMIX_KEY, settings);
  }, []);
  const [generatingAll, setGeneratingAll] = useState<{ done: number; total: number } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [generateLog, setGenerateLog] = useState<string[]>([]);
  const [sounding, setSounding] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  // Started as soon as the bar has the new source: a play button that only loads would need a second press.
  useEffect(() => {
    if (playing) void audio.current?.play().catch(() => {});
  }, [playing]);

  // Each row of chips counts within the search and the other row's choice, so a count says what pressing it would show.
  const searched = useDeferredValue(needle);
  const counts = useMemo(() => {
    const all = groups.flatMap((group) => group.slots).filter((slot) => matches(slot, { filter: "all", players, offered, needle: searched }));
    return Object.fromEntries([["all", all.length], ...DONENESS.map((d) => [d, all.filter((slot) => doneness(slot) === d).length])]) as Record<Filter, number>;
  }, [groups, players, offered, searched]);
  const anyVotes = useMemo(() => groups.some((group) => group.slots.some((slot) => playersSay(slot.designs) !== null)), [groups]);
  const playerCounts = useMemo(() => {
    const said = groups
      .flatMap((group) => group.slots)
      .filter((slot) => matches(slot, { filter, players: "all", offered, needle: searched }))
      .map((slot) => playersSay(slot.designs))
      .filter((say) => say !== null);
    return Object.fromEntries([["all", said.length], ...PLAYERS_SAY.map((say) => [say, said.filter((s) => s === say).length])]) as Record<
      PlayersFilter,
      number
    >;
  }, [groups, filter, offered, searched]);
  const anyOffers = useMemo(() => groups.some((group) => group.slots.some((slot) => slot.offers.length > 0)), [groups]);
  const offerCount = useMemo(
    () => groups.flatMap((group) => group.slots).filter((slot) => matches(slot, { filter, players, offered: true, needle: searched })).length,
    [groups, filter, players, searched],
  );

  const shown = useMemo(
    () => groups.map((group) => ({ group, slots: group.slots.filter((slot) => kept.has(slot.name)) })).filter(({ slots }) => slots.length > 0),
    [groups, kept],
  );
  const byRace = useMemo(() => {
    const races = new Map<string, SlotView[]>();
    for (const { group, slots } of shown) {
      const race = races.get(group.race);
      if (race) race.push(...slots);
      else races.set(group.race, [...slots]);
    }
    return races;
  }, [shown]);
  const narrowed = filter !== "all" || players !== "all" || offered || needle !== "";

  // A good slot is finished, so it folds to its header unless the reader narrowed to find it.
  const isFolded = useCallback((slot: SlotView) => folds[slot.name] ?? (doneness(slot) === "good" && !narrowed), [folds, narrowed]);
  // While narrowed every race opens, so a fold kept from before never hides a match; a fold made
  // then lasts only until the narrowing changes.
  const scope = `${filter}\n${players}\n${offered}\n${needle}`;
  const [scoped, setScoped] = useState({ scope, folds: NO_FOLDS });
  if (scoped.scope !== scope) setScoped({ scope, folds: NO_FOLDS });
  const narrowedFolds = scoped.scope === scope ? scoped.folds : NO_FOLDS;
  const foldNarrowed = useCallback(
    (races: string[], fold: boolean) =>
      setScoped((current) => ({ ...current, folds: { ...current.folds, ...Object.fromEntries(races.map((race) => [race, fold])) } })),
    [],
  );
  const foldRacesShown = narrowed ? foldNarrowed : foldRaces;
  // Races start folded, so the page opens as a list of them.
  const shownRaces = useMemo(() => [...byRace.keys()], [byRace]);
  const foldedRaces = useMemo(
    () => new Set(shownRaces.filter((race) => (narrowed ? (narrowedFolds[race] ?? false) : (raceFolds[race] ?? true)))),
    [shownRaces, raceFolds, narrowedFolds, narrowed],
  );
  const toggleRace = useCallback((race: string, fold: boolean) => foldRacesShown([race], fold), [foldRacesShown]);
  const shownSlots = useMemo(() => [...byRace.values()].flat(), [byRace]);
  const anyOpen = shownRaces.some((race) => !foldedRaces.has(race));
  const foldShown = () => foldRacesShown(shownRaces, anyOpen);
  const raceNames = ui.catalogue.facets.race;
  // Kept between renders so the index, drawn for every shown slot, skips a keystroke or a play.
  const raceEntries = useMemo(
    () =>
      [...byRace].map(([race, slots]) => ({
        race,
        label: named(raceNames, race),
        slots: slots.map((slot) => ({ name: slot.name, doneness: doneness(slot) })),
      })),
    [byRace, raceNames],
  );
  const allSlots = groups.flatMap((group) => group.slots);
  const deletable = viewer.designs && keys.elevenlabs && olderVoices(allSlots, viewer.id).length > 0;

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const play = useCallback((clip: Playing) => {
    const el = audio.current;
    if (el && playingRef.current?.src === clip.src) void (el.paused ? el.play().catch(() => {}) : el.pause());
    else setPlaying(clip);
  }, []);
  const player = useMemo(() => ({ play, isPlaying: (src: string) => sounding && playing?.src === src }), [play, sounding, playing]);

  const updateDesign = useCallback((changed: Design | Design[], takes?: Record<string, LiveSample>) => {
    if (takes) setLive((current) => ({ ...current, ...takes }));
    const designs = [changed].flat();
    setGroups((current) =>
      current.map((group) => ({
        ...group,
        slots: group.slots.map((slot) => {
          const mine = designs.filter((design) => design.slot === slot.name);
          if (mine.length === 0) return slot;
          const others = slot.designs.filter((d) => !mine.some((design) => design.id === d.id));
          return { ...slot, designs: [...others, ...mine].sort((a, b) => b.version - a.version) };
        }),
      })),
    );
  }, []);
  const editSlot = useCallback(
    (name: string, change: (slot: SlotView) => SlotView) =>
      setGroups((current) => current.map((group) => ({ ...group, slots: group.slots.map((slot) => (slot.name === name ? change(slot) : slot)) }))),
    [],
  );
  const fillSlot = useCallback((name: string, designs: Design[]) => editSlot(name, (slot) => ({ ...slot, designs, partial: false })), [editSlot]);
  const context = useMemo(
    () => ({
      lang,
      viewer,
      keys,
      own,
      sampleSettings,
      setSampleSettings: (slot: string, settings: PricedSettings | null) =>
        setSampleSettings((current) => {
          const next = { ...current };
          if (settings) next[slot] = settings;
          else delete next[slot];
          return next;
        }),
      live,
      drafts,
      remixSettings,
      setRemixSettings: keepRemixSettings,
      setDraft: (slot: string, draft: Draft | null) => {
        setDrafts((current) => {
          const next = { ...current };
          if (draft) next[slot] = draft;
          else delete next[slot];
          return next;
        });
        // The form may open far from the button pressed; it exists once this render lands.
        if (draft) {
          const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
          setTimeout(() => document.getElementById(`design-${slot}`)?.scrollIntoView({ behavior, block: "center" }));
        }
      },
      updateDesign,
      // The version below may have come in part; the slot fetches itself whole again.
      removeDesign: (removed: Design) =>
        editSlot(removed.slot, (slot) => ({ ...slot, designs: slot.designs.filter((design) => design.id !== removed.id), partial: true })),
      pointSlot: (name: string, voiceId: string) => editSlot(name, (slot) => ({ ...slot, pointedVoiceId: voiceId })),
      dropOffer: (name: string, id: number) => editSlot(name, (slot) => ({ ...slot, offers: slot.offers.filter((offer) => offer.id !== id) })),
      fillSlot,
    }),
    [lang, viewer, keys, own, sampleSettings, live, drafts, remixSettings, keepRemixSettings, updateDesign, editSlot, fillSlot],
  );

  const toGenerate =
    filter !== "needs-work" ? [] : shownSlots.filter((slot) => slot.designs[0] && isRevisable(slot.designs[0]));
  // Gemini may change the preview text's length; the old one is the estimate Voice Design bills by.
  const allCredits = toGenerate.reduce((sum, slot) => sum + slot.designs[0].previewText.length * PREVIEWS_PER_DESIGN, 0);
  async function generateAll() {
    setConfirmAll(false);
    setGenerateLog([]);
    // One slot at a time: Gemini answers a burst of revisions with 429s.
    await activity.each(
      fill(t.generateAll, { n: toGenerate.length }),
      toGenerate,
      (slot) => slot.name,
      async (slot, index) => {
        setGeneratingAll({ done: index, total: toGenerate.length });
        const design = slot.designs[0];
        let draft: Draft | null = null;
        try {
          draft = await requestRevision(place, design, fill(t.geminiRevision, { v: `v${design.version}` }));
          updateDesign(await designFrom(place, slot.name, draft));
          setDrafts(({ [slot.name]: _, ...rest }) => rest);
        } catch (err) {
          // A paid-for draft whose design failed waits in the slot's form.
          if (draft) setDrafts((current) => ({ ...current, [slot.name]: draft! }));
          setGenerateLog((lines) => [...lines, `${slot.name}: ${errorText(err)}`]);
          throw err;
        }
      },
    );
    setGeneratingAll(null);
  }

  const playersLabel: Record<PlayersFilter, string> = {
    all: t.playersAll,
    off: t.playersOff,
    mixed: t.playersMixed,
    fits: t.playersFits,
    "no-votes": t.playersNoVotes,
  };

  const label: Record<Filter, string> = { all: t.filterAll, ...donenessLabels(t) };

  return (
    <ActivityContext.Provider value={activity}>
      <WorkbenchContext.Provider value={context}>
        <PlayerContext.Provider value={player}>
          <div className="vd-layout" data-player={playing ? "" : undefined}>
            <VoiceIndex races={raceEntries} running={running} folded={foldedRaces} onToggleRace={toggleRace} onOpen={openSlot} />
            <div className="vd-main">
              <div className="vd-toolbar">
                <div className="bs-chips" role="group" aria-label={t.filterLabel}>
                  {(["all", ...DONENESS] as Filter[]).map((value) => (
                    <button
                      key={value}
                      type="button"
                      className="bs-chip"
                      aria-pressed={filter === value}
                      disabled={counts[value] === 0 && filter !== value && value !== "all"}
                      onClick={() => applyNarrowing({ filter: value })}
                    >
                      {label[value]}{" "}
                      <span className="bs-count">{counts[value]}</span>
                    </button>
                  ))}
                </div>
                {anyVotes ? (
                  <div className="bs-chips" role="group" aria-label={t.playersLabel}>
                    {(["all", ...PLAYERS_SAY] as PlayersFilter[]).map((value) => (
                      <button
                        key={value}
                        type="button"
                        className="bs-chip"
                        data-players={value}
                        aria-pressed={players === value}
                        disabled={playerCounts[value] === 0 && players !== value && value !== "all"}
                        onClick={() => applyNarrowing({ players: value })}
                      >
                        {playersLabel[value]}{" "}
                        <span className="bs-count">{playerCounts[value]}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {/* Kept while pressed: dismissing the last offer must not take away the way back. */}
                {anyOffers || offered ? (
                  <div className="bs-chips">
                    <button type="button" className="bs-chip" aria-pressed={offered} onClick={() => applyNarrowing({ offered: !offered })}>
                      {t.offers} <span className="bs-count">{offerCount}</span>
                    </button>
                  </div>
                ) : null}
                <button type="button" className="bs-btn" disabled={shownRaces.length === 0} onClick={foldShown}>
                  {anyOpen ? <ChevronsDownUp size={14} aria-hidden="true" /> : <ChevronsUpDown size={14} aria-hidden="true" />}
                  {anyOpen ? t.collapseAll : t.expandAll}
                </button>
                <label className="bs-search vd-search">
                  <Search size={15} aria-hidden="true" />
                  <input type="search" value={query} placeholder={t.searchPlaceholder} aria-label={t.searchPlaceholder} onChange={(event) => applyNarrowing({ query: event.target.value })} />
                </label>
              </div>

              {viewer.designs && filter === "needs-work" ? (
                <div className="vd-revise-all">
                  <InlineConfirm
                    question={fill(t.generateAllConfirm, { n: toGenerate.length, credits: allCredits })}
                    label={t.generateAllGo}
                    open={confirmAll}
                    danger={false}
                    Icon={Wand2}
                    onCancel={() => setConfirmAll(false)}
                    onConfirm={() => void generateAll()}
                    trigger={
                      <button
                        type="button"
                        className="bs-btn"
                        disabled={generatingAll !== null || toGenerate.length === 0 || !keys.gemini || !keys.elevenlabs}
                        onClick={() => setConfirmAll(true)}
                      >
                        {generatingAll ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />}
                        {generatingAll
                          ? fill(t.generateAllProgress, { n: generatingAll.done + 1, total: generatingAll.total })
                          : fill(t.generateAll, { n: toGenerate.length })}
                      </button>
                    }
                  />
                  <span className="vd-cost">{toGenerate.length > 0 ? fill(t.generateAllCost, { credits: allCredits }) : t.generateAllNone}</span>
                  {generateLog.length > 0 ? (
                    <ul className="vd-import-log" role="alert">
                      {generateLog.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}

              {viewer.designs && (!keys.elevenlabs || !keys.gemini) ? (
                <p className="vd-note">
                  {!keys.elevenlabs ? t.needsElevenLabsKey : t.needsGeminiKey}{" "}
                  <Link href={!keys.elevenlabs ? "/profile#elevenlabs-key" : "/profile#gemini-key"} className="vd-link">
                    {t.profileLink}
                  </Link>
                </p>
              ) : null}
              {!viewer.designs ? <p className="vd-note">{t.readOnly}</p> : null}

              {shown.length === 0 ? (
                <div className="vd-empty">
                  <p>{t.nothingMatches}</p>
                  {narrowed ? (
                    <button
                      type="button"
                      className="bs-btn"
                      onClick={() => applyNarrowing({ filter: "all", players: "all", offered: false, query: "" })}
                    >
                      {t.clearNarrowing}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {[...byRace].map(([race, slots]) => (
                <RaceBlock
                  key={race}
                  race={race}
                  name={named(raceNames, race)}
                  slots={slots}
                  open={!foldedRaces.has(race)}
                  toggleRace={toggleRace}
                  isFolded={isFolded}
                  toggleSlot={toggleSlot}
                />
              ))}

              {deletable || viewer.admin ? (
                <section className="vd-housekeeping" aria-labelledby="vd-housekeeping">
                  <h2 id="vd-housekeeping" className="vd-race-title">
                    {t.housekeeping}
                  </h2>
                  {deletable ? <DeleteOlder slots={allSlots} /> : null}
                  {viewer.admin ? <ImportForm /> : null}
                </section>
              ) : null}
            </div>
          </div>

          {playing ? (
            <div className="fixed inset-x-0 bottom-0 z-40">
              <AudioPlayer audioRef={audio} onPlayingChange={setSounding} src={playing.src} title={playing.title} meta={playing.meta} subtitle={playing.subtitle} />
            </div>
          ) : null}
        </PlayerContext.Provider>
      </WorkbenchContext.Provider>
    </ActivityContext.Provider>
  );
}
