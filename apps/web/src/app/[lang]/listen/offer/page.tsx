import type { Metadata } from "next";
import { redirect } from "next/navigation";

import BackstagePage from "@/components/backstage/BackstagePage";
import { body, display } from "@/components/landing/fonts";
import LandingHeader from "@/components/landing/LandingHeader";
import { SiteTextProvider } from "@/components/landing/SiteTextProvider";
import OfferVoice from "@/components/listen/OfferVoice";
import { UiTextProvider } from "@/components/UiTextProvider";
import { langName, localeHref } from "@/lib/lang";
import { pageLang, readingLang } from "@/lib/lang-server";
import { currentSession } from "@/lib/session";
import { siteText } from "@/lib/site-text";
import { fill } from "@/lib/site-text/format";
import { uiText } from "@/lib/ui-text";
import { offerVoices } from "@/lib/voice-offers/store";
import "@/components/landing/landing.css";

/** Where players send voices they designed: a page of its own, so it can be linked to. */
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ lang: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const t = (await uiText(await readingLang(await pageLang(params)))).listen.offer;
  return { title: `${t.title} · Spoken`, description: t.lede };
}

export default async function Page({ params }: Params) {
  const lang = await pageLang(params);
  const [ui, site, voices, session] = await Promise.all([
    readingLang(lang).then(uiText),
    siteText(lang),
    offerVoices(lang),
    currentSession(),
  ]);
  // A shared link can be opened in a language that takes no offers.
  if (voices.length === 0) redirect(localeHref(lang, "/listen"));
  const t = ui.listen;
  return (
    <SiteTextProvider text={site}>
      <UiTextProvider text={ui}>
        <div className={`bn ${display.variable} ${body.variable}`}>
          <LandingHeader t={site} />
          <BackstagePage
            title={t.offer.title}
            description={t.offer.lede}
            back={{ href: "/listen", label: fill(t.title, { lang: langName(lang) }) }}
          >
            <OfferVoice lang={lang} voices={voices} signedIn={session !== null} />
          </BackstagePage>
        </div>
      </UiTextProvider>
    </SiteTextProvider>
  );
}
