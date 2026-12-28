import { cloneName } from "@/lib/voices/clone-name";
import { pageLang, readingLang, requireSeenTeam } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { fill } from "@/lib/site-text/format";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import VoicesTabs from "@/components/voices/VoicesTabs";
import { apiKeyStatus, readApiKey } from "@/lib/api-key";
import { readPreference } from "@/lib/generation/preference";
import { isProvider } from "@/lib/generation/providers";
import { readSettings } from "@/lib/generation/settings";
import { generationRoster, isReadable, modelOptions } from "@/lib/generation/status";
import { voiceStudioRoster } from "@/lib/generation/speakers/voicestudio";
import { viewerOf } from "@/lib/grants/store";
import { can, canManageVoices, canViewVoices } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { aiAllowedIn } from "@/lib/teams/kind";
import { FISH_MODELS } from "@/lib/voices/fish";
import { seedClips } from "@/lib/voices/seedClips";
import { pinnedVoices } from "@/lib/voices/pins";
import { listReferences } from "@/lib/voices/references";
import { listSamples, type Sample } from "@/lib/voices/samples";
import { slots } from "@/lib/voices/slots";
import BackstagePage from "@/components/backstage/BackstagePage";
import Link from "@/components/LocaleLink";
import { langName } from "@/lib/lang";

export const metadata: Metadata = { title: "Voices · Spoken" };

// The account state is read live on every view: a voice created in the ElevenLabs dashboard
// rather than here should still show up, since the generator would find it either way.
export const dynamic = "force-dynamic";

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const lang = await pageLang(params);
  const text = await uiText(await readingLang(lang));
  const t = text.voices;
  const session = await currentSession();

  // 404 rather than a redirect, matching /admin: a member has no business learning that
  // this page exists. Open to whoever spends in the language, because this is where they
  // choose what they spend with; what the voices are made from stays the language admin's, inside.
  const viewer = session ? await viewerOf(session) : null;
  if (!session || !canViewVoices(viewer, lang) || !(await aiAllowedIn(lang))) notFound();
  await requireSeenTeam(lang);
  const userId = session.user.id;

  // The viewer's own account, since the generator resolves voices by name against the key
  // generating: this is the roster their lines would be spoken from. The page's language's
  // clones only -- a slot filled in English is empty in German until German clips are cloned.
  // Started first and never awaited here: the page draws at once and the roster streams in
  // after it, so an ElevenLabs that is slow or down costs the ElevenLabs parts of the page,
  // not the page. Without the subscription, which VoicesTabs asks for once the page is up.
  // A key row that will not open reads as none; /profile says which of the two it was.
  // Streamed, so a VoiceStudio service that is asleep does not hold up the page.
  const voiceStudio = readApiKey(userId, "voicestudio")
    .catch(() => null)
    .then((stored) => (stored ? voiceStudioRoster(stored, lang) : null))
    .then((roster) => roster && { existing: [...roster.ids.keys()], error: roster.error, model: roster.model });

  const account = readApiKey(userId)
    .catch(() => null)
    .then((key) => (key ? generationRoster({ apiKey: key, userId }, lang) : null))
    .then((roster) => {
      if (!roster) return null;
      return {
        models: modelOptions(roster),
        existing: isReadable(roster) ? [...roster.voiceIds.keys()] : null,
        error: roster.error,
      };
    });

  // The statuses, never the keys: sent to a client component as props.
  const [all, elevenStatus, fishStatus, voiceStudioStatus, preference, settings, references, pins] =
    await Promise.all([
      slots(lang),
      apiKeyStatus(userId),
      apiKeyStatus(userId, "fish"),
      apiKeyStatus(userId, "voicestudio"),
      readPreference(userId, lang),
      // The accent tags: the voices are everyone's, but how each language speaks them is its own.
      readSettings(lang),
      // Not the account's: a fish.audio reference is a row here, the same for every key.
      listReferences(lang),
      pinnedVoices(lang, userId),
    ]);

  // One readdir per slot, so the roster arrives with its clip counts already filled in
  // rather than each row fetching its own once expanded.
  const samples: Record<string, Sample[]> = Object.fromEntries(
    await Promise.all(
      all.map(async (slot) => [slot.name, await listSamples(cloneName(slot.name, lang))] as const),
    ),
  );

  // The slots voice/seed-clips can seed, read off the directory rather than guessed from the
  // name: a bare slot like bloodelf-female has clips and bloodelf-male has none, and another
  // language's set is only there once it has been fetched and pushed.
  const seedSlots = (
    await Promise.all(
      all.map(async (slot) =>
        (await seedClips(cloneName(slot.name, lang))).length > 0 ? slot.name : null,
      ),
    )
  ).filter((name) => name !== null);

  const { tab } = await searchParams;

  return (
    <BackstagePage
      title={fill(t.title, { lang: langName(lang) })}
      description={t.lede}
      actions={
        can(viewer, "configure", lang) ? (
          <Link href="/voices/design" className="bs-btn">
            {t.designLink}
          </Link>
        ) : null
      }
    >
      <VoicesTabs
        initialTab={isProvider(tab) ? tab : preference.provider}
        active={preference.provider}
        keys={{
          elevenlabs: elevenStatus !== null,
          fish: fishStatus !== null,
          voicestudio: voiceStudioStatus !== null,
        }}
        settings={{ elevenlabs: preference.elevenlabs, fish: preference.fish }}
        account={account}
        fishModels={FISH_MODELS.map((model) => ({
          id: model.id,
          label: model.label,
          preview: model.preview,
          price:
            model.usdPerMillionBytes === null
              ? t.priceNotPublished
              : model.usdPerMillionBytes === 0
                ? t.free
                : fill(t.perMillion, { price: model.usdPerMillionBytes }),
        }))}
        slots={all}
        initialSamples={samples}
        seedSlots={seedSlots}
        initialReferences={Object.fromEntries(references)}
        initialPins={[...pins]}
        raceTags={settings.config.raceTags}
        voiceStudio={voiceStudio}
        manager={canManageVoices(viewer, lang)}
        directs={can(viewer, "configure", lang)}
      />
    </BackstagePage>
  );
}
