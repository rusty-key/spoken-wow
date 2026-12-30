import type { Metadata } from "next";
import { notFound } from "next/navigation";

import BackstagePage from "@/components/backstage/BackstagePage";
import Workbench, { type GroupView, type SlotView } from "@/components/voice-design/Workbench";
import { apiKeyStatus } from "@/lib/api-key";
import type { CorpusLine } from "@/lib/corpus";
import { bareDirection, directionFor } from "@/lib/generation/narration";
import { readPreference } from "@/lib/generation/preference";
import { currentConfig } from "@/lib/generation/settings";
import { viewerOf } from "@/lib/grants/store";
import { langName, withLang } from "@/lib/lang";
import { pageLang, pagePlace, readingLang } from "@/lib/lang-server";
import { can, canManageVoices, canViewVoices, isAdmin } from "@/lib/permissions";
import { corpus, lineIndex } from "@/lib/quests/catalogue";
import { currentSession } from "@/lib/session";
import { aiAllowedIn } from "@/lib/teams/kind";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";
import { slotGroups } from "@/lib/voice-design/groups";
import { defaultSampleLines, previewTextCandidates, sampleText, slotNpcs } from "@/lib/voice-design/lines";
import { liveTakes, liveTakeUrl } from "@/lib/voice-design/live";
import { listSampleSettings, priced } from "@/lib/voice-design/sample-settings";
import { forViewer, sentDesigns } from "@/lib/voice-design/sent";
import { listDesigns } from "@/lib/voice-design/store";
import type { Design } from "@/lib/voice-design/types";
import { openOffers } from "@/lib/voice-offers/store";
import { cloneName } from "@/lib/voices/clone-name";
import { pointersOf } from "@/lib/voices/pointers";
import { listReferences, referenceText } from "@/lib/voices/references";
import { listSamples } from "@/lib/voices/samples";
import { slots, type VoiceSlot } from "@/lib/voices/slots";

export const metadata: Metadata = { title: "Voice design · Spoken" };

export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ status?: string; q?: string; players?: string; offers?: string }>;
}) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const { status, q, players, offers: offered } = await searchParams;
  const ui = await uiText(await readingLang(lang));
  const t = ui.voiceDesign;
  const session = await currentSession();
  // 404 rather than a redirect, as /voices: a member has no business learning this page exists.
  const viewer = session ? await viewerOf(session) : null;
  if (!session || !canViewVoices(viewer, lang) || !(await aiAllowedIn(lang))) notFound();
  const userId = session.user.id;
  const designer = can(viewer, "configure", lang);

  const [all, designs, references, { lines }, index, eleven, gemini, anthropic, preference, overrides, pointers, { raceTags }, offers] = await Promise.all([
    slots(lang),
    listDesigns(lang),
    listReferences(lang),
    corpus(lang),
    lineIndex(lang),
    apiKeyStatus(userId),
    apiKeyStatus(userId, "gemini"),
    apiKeyStatus(userId, "anthropic"),
    readPreference(userId, lang),
    listSampleSettings(lang),
    pointersOf(lang, userId),
    currentConfig(lang),
    openOffers(lang, designer),
  ]);
  const [own, ...slotSettings] = await priced([
    { modelId: preference.elevenlabs.modelId, voiceSettings: preference.elevenlabs.voiceSettings, slot: "" },
    ...Object.entries(overrides).map(([slot, settings]) => ({ ...settings, slot })),
  ]);
  const sampleSettings = Object.fromEntries(slotSettings.map(({ slot, ...settings }) => [slot, settings]));
  // One pass over the corpus: each slot's helpers then read only its own lines.
  const byVoice = new Map<string, CorpusLine[]>();
  for (const line of lines) {
    const own = byVoice.get(line.voice);
    if (own) own.push(line);
    else byVoice.set(line.voice, [line]);
  }

  // The game clip a slot is heard by: what fish.audio speaks it from, else its first stored clip.
  const firstClips = new Map(
    await Promise.all(
      all.map(async (slot) => [slot.name, references.has(slot.name) ? null : ((await listSamples(cloneName(slot.name, lang)))[0]?.file ?? null)] as const),
    ),
  );
  const referenceUrl = (slot: string): string | null => {
    if (references.has(slot)) return withLang(place, `/api/voices/${slot}/reference/audio`);
    const file = firstClips.get(slot);
    return file ? withLang(place, `/api/voices/${slot}/samples/${encodeURIComponent(file)}`) : null;
  };

  const bySlot = new Map<string, Design[]>();
  for (const found of designs) {
    const design = forViewer(found, designer);
    bySlot.set(design.slot, [...(bySlot.get(design.slot) ?? []), design]);
  }

  const live = await liveTakes(place, lang, index, designs.flatMap((design) => design.samples));

  const view = (slot: VoiceSlot): SlotView => {
    const own = byVoice.get(slot.name) ?? [];
    const designed = bySlot.get(slot.name) ?? [];
    const candidates = previewTextCandidates(own, slot.name);
    // Candidates too: a version made from one after the page loaded still finds its line.
    const texts = new Set([...candidates, ...designed.map((design) => design.previewText)]);
    const previewLines: SlotView["previewLines"] = {};
    for (const line of own) {
      const text = line.text.trim();
      if (texts.has(text) && !previewLines[text]) previewLines[text] = { lineId: line.lineId, npcName: line.npcName, src: liveTakeUrl(place, line) };
    }
    const sent = sentDesigns(designed);
    return {
      name: slot.name,
      lineCount: slot.lineCount,
      npcs: slotNpcs(own, slot.name),
      reference: referenceUrl(slot.name),
      referenceText: referenceText(references.get(slot.name)),
      direction: bareDirection(directionFor(slot.name, raceTags) ?? ""),
      candidates,
      sampleChars: defaultSampleLines(own, slot.name).reduce((sum, line) => sum + sampleText(line.text).length, 0),
      previewLines,
      designs: sent.designs,
      partial: sent.partial,
      offers: offers.get(slot.name) ?? [],
      pointedVoiceId: pointers.get(slot.name) ?? null,
    };
  };
  const groups: GroupView[] = slotGroups(all).map((group) => ({ ...group, slots: group.slots.map(view) }));

  return (
    <BackstagePage title={fill(t.title, { lang: langName(lang) })} description={t.lede} back={{ href: "/voices", label: ui.menu.voices }} width="wide">
      <Workbench
        groups={groups}
        live={live}
        viewer={{ id: userId, designs: designer, admin: isAdmin(session.user.role), managesVoices: canManageVoices(viewer, lang) }}
        keys={{ elevenlabs: eleven !== null, gemini: gemini !== null, anthropic: anthropic !== null }}
        own={{ modelId: own.modelId, voiceSettings: own.voiceSettings, rate: own.rate }}
        sampleSettings={sampleSettings}
        initialFilter={status}
        initialQuery={q}
        initialPlayers={players}
        initialOffered={offered === "1"}
      />
    </BackstagePage>
  );
}
