"use client";

import { ChevronRight, ChevronsDownUp, ChevronsUpDown, Loader2, Search, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import AudioPlayer from "@/components/AudioPlayer";
import { useLang, usePlace } from "@/components/LangProvider";
import Link from "@/components/LocaleLink";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import { DONENESS, donenessOf, isRevisable, onPage, type Doneness, PLAYERS_SAY, playersSay, type PlayersSay } from "@/lib/voice-design/groups";
import { parseRemixSettings, PREVIEWS_PER_DESIGN, REMIX_DEFAULTS, type RemixSettings } from "@/lib/voice-design/limits";
import type { Analysis, Design } from "@/lib/voice-design/types";

import AnalysePanel, { CompareBlindButton, useCompareBlind } from "./AnalysePanel";
import DeleteOlder from "./DeleteOlder";
import ImportForm from "./ImportForm";
import SlotRow from "./SlotRow";
import type { PricedSettings } from "@/lib/voice-design/sample-settings";

import { designFrom, requestRevision, WorkbenchContext, type Draft, type Playing, type Workbench as WorkbenchState } from "./context";


export type SlotView = {
  name: string;
  group: string;
  lineCount: number;
  npcs: string[];
  /** Where the slot's game clip plays, or null when it has none on the site. */
  reference: string | null;
  candidates: string[];
  /** The slot's lines that preview texts were taken from, by text. */
  previewLines: Record<string, { lineId: string; npcName: string; src: string }>;
  /** Characters of the default sample lines, for the cost before Sample is pressed. */
  sampleChars: number;
  /** Newest version first. */
  designs: Design[];
  /** The viewer's own: another member's pointer does not voice their lines. */
  pointedVoiceId: string | null;
};

export type GroupView = { group: string; analysis: Analysis | null; slots: SlotView[] };


type Filter = "all" | Doneness;

const isFilter = (value: string | undefined): value is Filter => value === "all" || DONENESS.includes(value as Doneness);

type PlayersFilter = "all" | PlayersSay;

const isPlayersFilter = (value: string | undefined): value is PlayersFilter =>
  value === "all" || PLAYERS_SAY.includes(value as PlayersSay);

const REMIX_KEY = "spoken.voiceDesign.remix";

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** What a search matches: the slot's name and who uses it, and the prompt and notes of each version on the page. */
function haystack(slot: SlotView): string {
  return [
    slot.name,
    ...slot.npcs,
    ...onPage(slot.designs).flatMap((design) => [design.prompt, design.previewText, ...design.reviews.map((review) => review.note)]),
  ]
    .join("\n")
    .toLowerCase();
}

type Narrowing = { filter: Filter; players: PlayersFilter; needle: string };

function matches(slot: SlotView, { filter, players, needle }: Narrowing): boolean {
  return (
    (filter === "all" || donenessOf(slot.designs[0] ?? null) === filter) &&
    (players === "all" || playersSay(slot.designs) === players) &&
    (!needle || haystack(slot).includes(needle))
  );
}

/** The slots a narrowing picks, decided when it is chosen. */
const picked = (groups: GroupView[], narrowing: Narrowing) =>
  new Set(groups.flatMap((group) => group.slots).filter((slot) => matches(slot, narrowing)).map((slot) => slot.name));

function GroupBlock({
  group,
  open,
  doneness,
  folded,
  toggleSlot,
}: {
  group: GroupView;
  open: boolean;
  doneness: (slot: SlotView) => Doneness;
  folded: ReadonlySet<string>;
  toggleSlot: (name: string) => void;
}) {
  const t = useUiText().voiceDesign;
  const compare = useCompareBlind(group.group);
  const states = group.slots.map(doneness);
  return (
    <details className="vd-group" open={open || undefined}>
      <summary className="vd-group-head">
        <ChevronRight className="vd-chevron" size={16} aria-hidden="true" />
        <span className="vd-group-title">{capital(group.group.split("-")[1] ?? group.group)}</span>
        <span className="vd-group-counts">
          {fill(t.groupCounts, {
            slots: group.slots.length,
            good: states.filter((s) => s === "good").length,
            work: states.filter((s) => s === "needs-work").length,
          })}
        </span>
        <CompareBlindButton compare={compare} analysis={group.analysis} slots={group.slots} />
      </summary>
      <div className="vd-group-body">
        <AnalysePanel analysis={group.analysis} compare={compare} />
        {group.slots.map((slot) => (
          <SlotRow key={slot.name} slot={slot} doneness={doneness(slot)} open={!folded.has(slot.name)} onToggle={() => toggleSlot(slot.name)} />
        ))}
      </div>
    </details>
  );
}

export default function Workbench({
  groups: initialGroups,
  live: initialLive,
  viewer,
  keys,
  own,
  sampleSettings: initialSampleSettings,
  initialFilter,
  initialQuery,
  initialPlayers,
}: {
  groups: GroupView[];
  live: Record<string, string>;
  viewer: WorkbenchState["viewer"];
  keys: WorkbenchState["keys"];
  own: WorkbenchState["own"];
  sampleSettings: WorkbenchState["sampleSettings"];
  /** From the URL, so a reload or a shared link keeps what was being looked at. */
  initialFilter?: string;
  initialQuery?: string;
  initialPlayers?: string;
}) {
  const t = useUiText().voiceDesign;
  const lang = useLang();
  const place = usePlace();
  const [groups, setGroups] = useState(initialGroups);
  const [live, setLive] = useState(initialLive);
  const [sampleSettings, setSampleSettings] = useState(initialSampleSettings);
  const [filter, setFilter] = useState<Filter>(isFilter(initialFilter) ? initialFilter : "all");
  const [query, setQuery] = useState(initialQuery ?? "");
  const [players, setPlayers] = useState<PlayersFilter>(isPlayersFilter(initialPlayers) ? initialPlayers : "all");
  // Chosen once per filter or search: a slot reviewed or given a new version stays put, rather than
  // vanishing from under the hand that changed it.
  const [kept, setKept] = useState(() =>
    picked(initialGroups, { filter, players, needle: query.trim().toLowerCase() }),
  );
  // Written without a navigation: a navigation would re-render the page, which reads the whole corpus.
  const keepInUrl = (name: string, value: string, unset: string) => {
    const url = new URL(window.location.href);
    if (value === unset) url.searchParams.delete(name);
    else url.searchParams.set(name, value);
    window.history.replaceState(null, "", url);
  };
  const narrow = (changed: Partial<Narrowing>) =>
    setKept(picked(groups, { filter, players, needle: query.trim().toLowerCase(), ...changed }));
  const chooseFilter = (value: Filter) => {
    setFilter(value);
    narrow({ filter: value });
    keepInUrl("status", value, "all");
  };
  const choosePlayers = (value: PlayersFilter) => {
    setPlayers(value);
    narrow({ players: value });
    keepInUrl("players", value, "all");
  };
  const search = (value: string) => {
    setQuery(value);
    narrow({ needle: value.trim().toLowerCase() });
    keepInUrl("q", value, "");
  };
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // Slots folded to their header, to find one in a long race quickly; every slot starts open.
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const toggleSlot = (name: string) =>
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const [playing, setPlaying] = useState<Playing | null>(null);
  const [remixSettings, setRemixSettings] = useState<RemixSettings>(REMIX_DEFAULTS);
  // Kept per browser, so a setting that worked carries to the next session; read after mount so
  // the server's render matches the first client one.
  useEffect(() => {
    try {
      const kept = parseRemixSettings(JSON.parse(window.localStorage?.getItem(REMIX_KEY) ?? "null"));
      if (typeof kept !== "string") setRemixSettings({ ...REMIX_DEFAULTS, ...Object.fromEntries(Object.entries(kept).filter(([, v]) => v !== null)) });
    } catch {
      // Storage blocked or a value this release cannot read: the defaults stand.
    }
  }, []);
  const keepRemixSettings = (settings: RemixSettings) => {
    setRemixSettings(settings);
    try {
      window.localStorage?.setItem(REMIX_KEY, JSON.stringify(settings));
    } catch {
      // Storage blocked: the settings last for this visit.
    }
  };
  const [generatingAll, setGeneratingAll] = useState<{ done: number; total: number } | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [generateLog, setGenerateLog] = useState<string[]>([]);
  const [sounding, setSounding] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  // Started as soon as the bar has the new source: a play button that only loads would need a second press.
  useEffect(() => {
    if (playing) void audio.current?.play().catch(() => {});
  }, [playing]);

  const doneness = (slot: SlotView): Doneness => donenessOf(slot.designs[0] ?? null);
  const counts = useMemo(() => {
    const all = groups.flatMap((group) => group.slots);
    return Object.fromEntries([["all", all.length], ...DONENESS.map((d) => [d, all.filter((slot) => doneness(slot) === d).length])]) as Record<Filter, number>;
  }, [groups]);
  const playerCounts = useMemo(() => {
    const said = groups.flatMap((group) => group.slots).map((slot) => playersSay(slot.designs)).filter((say) => say !== null);
    return Object.fromEntries([["all", said.length], ...PLAYERS_SAY.map((say) => [say, said.filter((s) => s === say).length])]) as Record<
      PlayersFilter,
      number
    >;
  }, [groups]);

  const needle = query.trim().toLowerCase();
  const shown = groups
    .map((group) => ({
      ...group,
      slots: group.slots.filter((slot) => kept.has(slot.name)),
    }))
    .filter((group) => group.slots.length > 0);
  const races = [...new Set(shown.map((group) => group.group.split("-")[0]))];
  const narrowed = filter !== "all" || players !== "all" || needle !== "";

  const context = {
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
    play: (clip: Playing) => {
      const el = audio.current;
      if (el && playing?.src === clip.src) void (el.paused ? el.play().catch(() => {}) : el.pause());
      else setPlaying(clip);
    },
    isPlaying: (src: string) => sounding && playing?.src === src,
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
      if (draft) setTimeout(() => document.getElementById(`design-${slot}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
    },
    updateDesign: (changed: Design | Design[], takes?: Record<string, string>) => {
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
    },
    removeDesign: (removed: Design) =>
      setGroups((current) =>
        current.map((group) => ({
          ...group,
          slots: group.slots.map((slot) =>
            slot.name === removed.slot ? { ...slot, designs: slot.designs.filter((design) => design.id !== removed.id) } : slot,
          ),
        })),
      ),
    updateAnalysis: (analysis: Analysis) =>
      setGroups((current) => current.map((group) => (group.group === analysis.group ? { ...group, analysis } : group))),
    pointSlot: (name: string, voiceId: string) =>
      setGroups((current) =>
        current.map((group) => ({ ...group, slots: group.slots.map((slot) => (slot.name === name ? { ...slot, pointedVoiceId: voiceId } : slot)) })),
      ),
  };

  const toGenerate =
    filter !== "needs-work" ? [] : shown.flatMap((group) => group.slots).filter((slot) => slot.designs[0] && isRevisable(slot.designs[0]));
  // Gemini may change the preview text's length; the old one is the estimate Voice Design bills by.
  const allCredits = toGenerate.reduce((sum, slot) => sum + slot.designs[0].previewText.length * PREVIEWS_PER_DESIGN, 0);
  async function generateAll() {
    setConfirmAll(false);
    setGenerateLog([]);
    // One slot at a time: Gemini answers a burst of revisions with 429s.
    for (const [index, slot] of toGenerate.entries()) {
      setGeneratingAll({ done: index, total: toGenerate.length });
      const design = slot.designs[0];
      let draft: Draft | null = null;
      try {
        draft = await requestRevision(place, design, fill(t.geminiRevision, { v: `v${design.version}` }));
        context.updateDesign(await designFrom(place, slot.name, draft));
        setDrafts(({ [slot.name]: _, ...rest }) => rest);
      } catch (err) {
        // A paid-for draft whose design failed waits in the slot's form.
        if (draft) setDrafts((current) => ({ ...current, [slot.name]: draft! }));
        setGenerateLog((lines) => [...lines, `${slot.name}: ${err instanceof Error ? err.message : String(err)}`]);
      }
    }
    setGeneratingAll(null);
  }

  const playersLabel: Record<PlayersFilter, string> = {
    all: t.playersAll,
    off: t.playersOff,
    mixed: t.playersMixed,
    fits: t.playersFits,
    "no-votes": t.playersNoVotes,
  };

  const label: Record<Filter, string> = {
    all: t.filterAll,
    none: t.statusNone,
    pending: t.statusPending,
    "needs-work": t.statusNeedsWork,
    good: t.statusGood,
  };

  return (
    <WorkbenchContext.Provider value={context}>
      <div className="vd-toolbar">
        <div className="bs-chips" role="group" aria-label={t.filterLabel}>
          {(["all", ...DONENESS] as Filter[]).map((value) => (
            <button
              key={value}
              type="button"
              className="bs-chip"
              aria-current={filter === value ? "page" : undefined}
              onClick={() => chooseFilter(value)}
            >
              {label[value]}
              <span className="bs-count">{counts[value]}</span>
            </button>
          ))}
        </div>
        {playerCounts.all > 0 ? (
          <div className="bs-chips" role="group" aria-label={t.playersLabel}>
            {(["all", ...PLAYERS_SAY] as PlayersFilter[]).map((value) => (
              <button
                key={value}
                type="button"
                className="bs-chip"
                data-players={value}
                aria-current={players === value ? "page" : undefined}
                onClick={() => choosePlayers(value)}
              >
                {playersLabel[value]}
                <span className="bs-count">{playerCounts[value]}</span>
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className="bs-btn"
          onClick={() => setFolded(folded.size > 0 ? new Set() : new Set(groups.flatMap((group) => group.slots.map((slot) => slot.name))))}
        >
          {folded.size > 0 ? <ChevronsUpDown size={14} aria-hidden="true" /> : <ChevronsDownUp size={14} aria-hidden="true" />}
          {folded.size > 0 ? t.expandAll : t.collapseAll}
        </button>
        <label className="bs-search vd-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={query} placeholder={t.searchPlaceholder} aria-label={t.searchPlaceholder} onChange={(event) => search(event.target.value)} />
        </label>
      </div>

      {viewer.designs && filter === "needs-work" ? (
        <div className="vd-revise-all">
          {confirmAll ? (
            <span className="vd-confirm">
              {fill(t.generateAllConfirm, { n: toGenerate.length, credits: allCredits })}
              <button type="button" className="bs-btn vd-btn-go" onClick={() => void generateAll()}>
                <Wand2 size={14} aria-hidden="true" />
                {t.generateAllGo}
              </button>
              <button type="button" className="bs-btn bs-btn-text" onClick={() => setConfirmAll(false)}>
                {t.cancel}
              </button>
            </span>
          ) : (
            <>
              <button
                type="button"
                className="bs-btn vd-btn-go"
                disabled={generatingAll !== null || toGenerate.length === 0 || !keys.gemini || !keys.elevenlabs}
                onClick={() => setConfirmAll(true)}
              >
                {generatingAll ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : <Wand2 size={14} aria-hidden="true" />}
                {generatingAll
                  ? fill(t.generateAllProgress, { n: generatingAll.done + 1, total: generatingAll.total })
                  : fill(t.generateAll, { n: toGenerate.length })}
              </button>
              <span className="vd-cost">{toGenerate.length > 0 ? fill(t.generateAllCost, { credits: allCredits }) : t.generateAllNone}</span>
            </>
          )}
          {generateLog.length > 0 ? (
            <ul className="vd-import-log" role="alert">
              {generateLog.map((line, index) => (
                <li key={index}>{line}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {viewer.designs && keys.elevenlabs ? <DeleteOlder slots={groups.flatMap((group) => group.slots)} /> : null}

      {viewer.designs && (!keys.elevenlabs || !keys.gemini) ? (
        <p className="vd-note">
          {!keys.elevenlabs ? t.needsElevenLabsKey : t.needsGeminiKey}{" "}
          <Link href={!keys.elevenlabs ? "/profile#elevenlabs-key" : "/profile#gemini-key"} className="vd-link">
            {t.profileLink}
          </Link>
        </p>
      ) : null}
      {!viewer.designs ? <p className="vd-note">{t.readOnly}</p> : null}

      {shown.length === 0 ? <p className="vd-empty">{t.nothingMatches}</p> : null}

      {races.map((race) => (
        <section key={race} className="vd-race" aria-labelledby={`race-${race}`}>
          <h2 id={`race-${race}`} className="vd-race-title">
            {capital(race)}
          </h2>
          {shown
            .filter((group) => group.group.split("-")[0] === race)
            .map((group) => (
              <GroupBlock
                key={`${group.group}:${narrowed}`}
                group={group}
                open={narrowed || group.slots.some((slot) => slot.designs.length > 0)}
                doneness={doneness}
                folded={folded}
                toggleSlot={toggleSlot}
              />
            ))}
        </section>
      ))}

      {viewer.admin ? <ImportForm /> : null}

      {playing ? (
        <div className="fixed inset-x-0 bottom-0 z-40">
          <AudioPlayer audioRef={audio} onPlayingChange={setSounding} src={playing.src} title={playing.title} meta={playing.meta} subtitle={playing.subtitle} />
        </div>
      ) : null}
    </WorkbenchContext.Provider>
  );
}
