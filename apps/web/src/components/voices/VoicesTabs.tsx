"use client";

import { useEffect, useState } from "react";
import { Check, Loader2, Pencil, SlidersHorizontal, Sparkles } from "lucide-react";

import { useLang, usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import { fill } from "@/lib/site-text/format";
import Link from "@/components/LocaleLink";
import VoiceSlotList from "@/components/VoiceSlotList";
import type { ReferenceView } from "@/components/FishReference";
import { PROVIDER_NAME, PROVIDERS, type Provider } from "@/lib/generation/providers";
import { isS3FishModel } from "@/lib/generation/layout";
import { langName, withLang } from "@/lib/lang";
import { cn } from "@/lib/utils";
import type { Sample } from "@/lib/voices/samples";
import type { VoiceSlot } from "@/lib/voices/slots";

import {
  ElevenLabsSettingsForm,
  FishSettingsForm,
  VoiceStudioSettings,
  saveSettings,
  type ElevenLabsModelOption,
  type FishModelOption,
  type Settings,
} from "./GeneratorSettings";
import PopulateDialog from "./PopulateDialog";
import { useSettled } from "@/components/useSettled";

/** Where each provider's key is set, on /profile. */
const KEY_ANCHOR: Record<Provider, string> = {
  elevenlabs: "/profile#elevenlabs-key",
  fish: "/profile#fish-key",
  voicestudio: "/profile#voicestudio-key",
};

/** The viewer's VoiceStudio profiles that match a slot, or why the service did not answer. */
type VoiceStudioView = { existing: string[]; error: string | null; model: string | null };

/** The viewer's ElevenLabs account as the page needs it, once ElevenLabs has answered. */
type AccountView = {
  /** Null when the account could not be read. */
  models: ElevenLabsModelOption[] | null;
  /** Voice names in the account, or null when it could not be read. */
  existing: string[] | null;
  /** Why the account could not be read, or null. */
  error: string | null;
};

type Props = {
  initialTab: Provider;
  /** The generator the viewer spends with in this language. */
  active: Provider;
  keys: Record<Provider, boolean>;
  settings: Settings;
  /**
   * The account, still being read when the page arrives: ElevenLabs is not allowed to hold
   * the page back. Resolves to null when there is no key to read it with.
   */
  account: Promise<AccountView | null>;
  fishModels: FishModelOption[];
  slots: VoiceSlot[];
  initialSamples: Record<string, Sample[]>;
  /** Slots with seed clips to import in this language. */
  seedSlots: string[];
  initialReferences: Record<string, ReferenceView>;
  /** The voices the viewer pinned to fish.audio. */
  initialPins: string[];
  raceTags: Record<string, string>;
  voiceStudio: Promise<VoiceStudioView | null>;
  manager: boolean;
  /** May change this language's directions. */
  directs: boolean;
};

/**
 * One language's voices, one provider at a time.
 *
 * The tab is only which provider is being looked at; which one lines are generated with is
 * Activate, per language, so browsing fish.audio's references never moves anybody's next
 * batch. The tab is kept in the URL without a navigation: the page reads the ElevenLabs
 * account on every render, and flipping a tab is no reason to ask it again.
 */
/** What the ElevenLabs settings say under the model picker about where its options stand. */
function modelsNote(
  t: ReturnType<typeof useUiText>["voices"],
  hasKey: boolean,
  reading: boolean,
  account: AccountView | null | undefined,
): string | null {
  if (!hasKey) return t.modelsAfterKey;
  if (reading) return t.readingModels;
  if (account?.models) return null;
  return t.modelsUnreadable;
}

export default function VoicesTabs(props: Props) {
  const text = useUiText();
  const t = text.voices;
  const lang = useLang();
  const place = usePlace();
  const [tab, setTab] = useState(props.initialTab);
  const [active, setActive] = useState(props.active);
  const [activating, setActivating] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);
  const [settings, setSettings] = useState(props.settings);
  const [editing, setEditing] = useState(false);
  const [populating, setPopulating] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [samples, setSamples] = useState(props.initialSamples);
  const [references, setReferences] = useState(props.initialReferences);
  const [pins, setPins] = useState<ReadonlySet<string>>(() => new Set(props.initialPins));
  const settled = useSettled(props.account);
  const account: AccountView | null | undefined =
    settled &&
    ("value" in settled ? settled.value : { models: null, existing: null, error: settled.error });
  const reading = props.keys.elevenlabs && settled === undefined;
  // Held as state so a voice flips to "in your account" without a reload; the server value
  // is the account, read fresh on every page view. Null until it is read, and if it cannot be.
  const [present, setPresent] = useState<Set<string> | null>(null);
  // Merged, not replaced: a voice cloned while the read was in flight is in the account
  // whether or not the read saw it.
  const existing = account?.existing;
  useEffect(() => {
    if (existing) setPresent((current) => new Set([...existing, ...(current ?? [])]));
  }, [existing]);
  const voiceStudioSettled = useSettled(props.voiceStudio);
  const voiceStudio: VoiceStudioView | null | undefined =
    voiceStudioSettled &&
    ("value" in voiceStudioSettled
      ? voiceStudioSettled.value
      : { existing: [], error: voiceStudioSettled.error, model: null });
  const voiceStudioPresent = voiceStudio ? new Set(voiceStudio.existing) : null;
  // Counted up as the dialog fills slots, so its "free" never promises room already spent.
  // Null until /api/voices/subscription answers: ElevenLabs takes a second or more to say,
  // and nothing else on the page should wait for it.
  const [slotsUsed, setSlotsUsed] = useState<number | null>(null);
  const [slotLimit, setSlotLimit] = useState<number | null>(null);

  const hasElevenLabsKey = props.keys.elevenlabs;
  useEffect(() => {
    if (!hasElevenLabsKey) return;
    let cancelled = false;
    fetch(withLang(place, "/api/voices/subscription"))
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { slotsUsed: number | null; slotLimit: number | null } | null) => {
        if (cancelled || !body) return;
        setSlotsUsed(body.slotsUsed);
        setSlotLimit(body.slotLimit);
      })
      // Unknown is drawn as no count at all, which is what a failure should look like too.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [place, hasElevenLabsKey]);

  function cloned(voice: string) {
    if (!present?.has(voice)) setSlotsUsed((used) => (used === null ? null : used + 1));
    setPresent((current) => new Set(current ?? []).add(voice));
  }

  function choose(next: Provider) {
    setTab(next);
    setActivateError(null);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  }

  async function activate() {
    setActivating(true);
    setActivateError(null);
    try {
      const response = await fetch(withLang(place, "/api/voices/generator"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: tab }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? fill(t.settings.couldNotActivate, { status: response.status }));
      setActive(tab);
    } catch (error) {
      setActivateError(error instanceof Error ? error.message : String(error));
    } finally {
      setActivating(false);
    }
  }

  async function save(change: Partial<Settings>) {
    setSettings(await saveSettings({ ...settings, ...change }));
  }

  const total = props.slots.length;
  const cloneable = props.slots.filter((slot) => (samples[slot.name] ?? []).length > 0);
  const countIn = (names: Set<string> | null) =>
    names && props.slots.filter((slot) => names.has(slot.name)).length;
  const created = countIn(present);
  const voiceStudioCreated = countIn(voiceStudioPresent);
  const referenced = props.slots.filter((slot) => slot.name in references).length;
  // Null while it is not known yet.
  const ready: Record<Provider, number | null> = {
    elevenlabs: created,
    fish: referenced,
    voicestudio: voiceStudioCreated,
  };
  const hasKey = props.keys[tab];

  const models: Record<Provider, string> = {
    elevenlabs:
      account?.models?.find((each) => each.id === settings.elevenlabs.modelId)?.name ?? settings.elevenlabs.modelId,
    fish: props.fishModels.find((each) => each.id === settings.fish.model)?.label ?? settings.fish.model,
    voicestudio: voiceStudio?.model ?? "VoiceStudio",
  };
  const model = models[tab];
  const voice = settings.elevenlabs.voiceSettings;

  return (
    <>
      <div className="vo-tabbar">
        <div role="tablist" aria-label={t.generator} className="bs-tabs">
          {PROVIDERS.map((provider) => (
            <button
              key={provider}
              type="button"
              role="tab"
              aria-selected={tab === provider}
              aria-current={tab === provider ? "page" : undefined}
              onClick={() => choose(provider)}
              className="bs-tab"
            >
              {PROVIDER_NAME[provider]}
              {active === provider && (
                <Check className="vo-active-mark" aria-label={fill(t.activeIn, { n: langName(lang) })} />
              )}
              <span className="bs-count">
                {ready[provider] === null ? total : `${ready[provider]} / ${total}`}
              </span>
            </button>
          ))}
        </div>

        {props.manager && (
          <button
            type="button"
            className={cn("bs-btn vo-sm", editing ? "bs-btn-primary" : "bs-btn-text")}
            aria-pressed={editing}
            onClick={() => setEditing(!editing)}
          >
            <Pencil />
            {editing ? t.doneEditingSources : t.editSources}
          </button>
        )}
      </div>

      <section role="tabpanel" aria-label={PROVIDER_NAME[tab]}>
        <div className="vo-gen">
          {active === tab ? (
            <span className="vo-pill">
              <Check aria-hidden />
              {fill(t.activeIn, { n: langName(lang) })}
            </span>
          ) : (
            <button
              type="button"
              className="bs-btn bs-btn-primary vo-sm"
              disabled={!hasKey || activating}
              onClick={activate}
            >
              {activating && <Loader2 className="animate-spin" />}
              {fill(t.activateFor, { lang: langName(lang) })}
            </button>
          )}
          {!hasKey && (
            <span className="vo-note">
              {fill(t.needsKeyBefore, { provider: PROVIDER_NAME[tab] })}
              <Link href={KEY_ANCHOR[tab]} className="vo-link">
                {t.addKeyOnProfile}
              </Link>
            </span>
          )}

          <span className="vo-summary">
            <b>{model}</b>
            {tab === "elevenlabs" ? (
              <>
                <i>·</i>{t.settings.stability} {decimal(voice.stability)}
                <i>·</i>{t.settings.similarity} {decimal(voice.similarity_boost)}
                <i>·</i>{t.settings.style} {decimal(voice.style)}
                {voice.use_speaker_boost && (
                  <>
                    <i>·</i>{t.settings.speakerBoost}
                  </>
                )}
              </>
            ) : tab === "voicestudio" ? null : (
              <>
                <i>·</i>{t.settings.temperature} {decimal(settings.fish.temperature)}
                <i>·</i>{t.settings.topPLabel} {decimal(settings.fish.topP)}
                <i>·</i>{t.settings.speed} {decimal(settings.fish.speed)}
              </>
            )}
          </span>

          <span className="vo-gen-actions">
            {tab === "elevenlabs" && reading && (
              <span className="vo-note inline-flex items-center gap-1.5">
                <Loader2 className="size-3 animate-spin" aria-hidden />
                {t.readingAccount}
              </span>
            )}
            <button
              type="button"
              className="bs-btn bs-btn-text vo-sm"
              aria-expanded={showSettings}
              aria-controls="voice-settings"
              onClick={() => setShowSettings(!showSettings)}
            >
              <SlidersHorizontal />
              {t.settings.settingsTitle}
            </button>
            {tab === "elevenlabs" && props.keys.elevenlabs && present !== null && (
              <button type="button" className="bs-btn vo-outline vo-sm" onClick={() => setPopulating(true)}>
                <Sparkles />
                {t.populateMine}
              </button>
            )}
          </span>
        </div>

        {activateError && (
          <p role="alert" className="vo-alert">
            {activateError}
          </p>
        )}
        {tab === "elevenlabs" && props.keys.elevenlabs && account?.error && (
          <p role="alert" className="vo-alert">
            {fill(t.settings.couldNotReadAccount, { error: account.error })}
          </p>
        )}
        {tab === "voicestudio" && voiceStudio?.error && (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
          >
            Could not read VoiceStudio profiles: {voiceStudio.error}
          </div>
        )}

        {/* Hidden rather than unmounted, so closing it keeps an unsaved edit. */}
        <div id="voice-settings" className="vo-settings" hidden={!showSettings}>
          {tab === "elevenlabs" ? (
            <ElevenLabsSettingsForm
              key={JSON.stringify(settings.elevenlabs)}
              saved={settings.elevenlabs}
              models={account?.models ?? null}
              modelsNote={modelsNote(t, props.keys.elevenlabs, reading, account)}
              onSave={(elevenlabs) => save({ elevenlabs })}
            />
          ) : tab === "voicestudio" ? (
            <VoiceStudioSettings model={voiceStudio?.model ?? null} />
          ) : (
            <FishSettingsForm
              key={JSON.stringify(settings.fish)}
              saved={settings.fish}
              models={props.fishModels}
              onSave={(fish) => save({ fish })}
            />
          )}
        </div>

        {tab === "elevenlabs" && props.keys.elevenlabs && present !== null && (
          <PopulateDialog
            open={populating}
            onClose={() => setPopulating(false)}
            cloneable={cloneable.map((slot) => slot.name)}
            present={present}
            slotsUsed={slotsUsed}
            slotLimit={slotLimit}
            onCloned={cloned}
          />
        )}

        <VoiceSlotList
          tab={tab}
          slots={props.slots}
          present={present}
          setPresent={setPresent}
          samples={samples}
          setSamples={setSamples}
          seedSlots={props.seedSlots}
          references={references}
          setReferences={setReferences}
          pins={pins}
          setPins={setPins}
          raceTags={props.raceTags}
          directs={props.directs}
          editing={editing}
          canClone={props.keys.elevenlabs}
          voiceStudioPresent={voiceStudioPresent}
          s3={isS3FishModel(settings.fish.model)}
        />
      </section>
    </>
  );
}

/** A 0-1 setting in the viewer's own decimal style, as the number inputs show it. */
function decimal(value: number): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
