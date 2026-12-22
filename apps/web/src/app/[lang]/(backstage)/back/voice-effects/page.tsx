import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import VoiceEffectsEditor from "@/components/back/VoiceEffectsEditor";
import { Toaster } from "@/components/ui/toast";
import { Contained } from "@/components/Width";
import { pageLang, readingLang } from "@/lib/lang-server";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { uiText } from "@/lib/ui-text";
import { readEffects } from "@/lib/voices/effects";

export const metadata: Metadata = { title: "Voice effects · Spoken" };

export const dynamic = "force-dynamic";

/** Site owners only: a voice's effects change every clip of it in a pack. */
export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const session = await currentSession();
  if (!session || !isAdmin(session.user.role)) notFound();
  const lang = await pageLang(params);
  const [ui, effects] = await Promise.all([uiText(await readingLang(lang)), readEffects(lang)]);
  const t = ui.admin.voiceEffects;
  return (
    <main className="pb-36">
      <BackHeaderView tab="voice-effects" description={t.lede} />
      <Toaster>
        <Contained className="pt-6">
          <VoiceEffectsEditor initial={effects} />
        </Contained>
      </Toaster>
    </main>
  );
}
