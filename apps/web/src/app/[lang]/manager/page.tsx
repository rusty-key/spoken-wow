import type { Metadata } from "next";

import { body, display } from "@/components/landing/fonts";
import LandingFooter from "@/components/landing/LandingFooter";
import LandingHeader from "@/components/landing/LandingHeader";
import ManagerDownloads from "@/components/landing/ManagerDownloads";
import ManagerWindow from "@/components/landing/ManagerWindow";
import { SiteTextProvider } from "@/components/landing/SiteTextProvider";
import { pageLang } from "@/lib/lang-server";
import { siteText } from "@/lib/site-text";
import "@/components/landing/landing.css";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { manager } = await siteText(await pageLang(params));
  return { title: `${manager.title} · Spoken`, description: manager.lead };
}

/** The front page's Manager section on an address of its own, so it can be linked to. */
export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const t = await siteText(await pageLang(params));
  return (
    <SiteTextProvider text={t}>
      <div className={`bn ${display.variable} ${body.variable}`}>
        <a className="bn-skip" href="#main">
          {t.skip}
        </a>
        <LandingHeader t={t} />

        <main id="main" tabIndex={-1}>
          <section className="bn-section">
            <div className="bn-wrap">
              <div className="bn-manager">
                <div>
                  <h1 className="bn-display bn-h2">{t.manager.title}</h1>
                  <p className="bn-lead">{t.manager.lead}</p>
                  <ul className="bn-pros">
                    {t.install.managerPros.map((pro) => (
                      <li key={pro}>{pro}</li>
                    ))}
                  </ul>
                  <ManagerDownloads t={t.install} newTab={t.newTab} />
                </div>
                <ol className="bn-steps">
                  <li>
                    <strong>{t.manager.step1}</strong>
                    <span>{t.manager.step1Text}</span>
                  </li>
                  <li>
                    <strong>{t.manager.step2}</strong>
                    <span>{t.manager.step2Text}</span>
                  </li>
                  <li>
                    <strong>{t.manager.step3}</strong>
                    <span>{t.manager.step3Text}</span>
                  </li>
                </ol>
              </div>

              <div className="bn-stage">
                <ManagerWindow label={t.manager.windowLabel} />
              </div>
            </div>
          </section>
        </main>

        <LandingFooter t={t} />
      </div>
    </SiteTextProvider>
  );
}
