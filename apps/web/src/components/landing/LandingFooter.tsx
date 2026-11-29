import Image from "next/image";

import Link from "@/components/LocaleLink";
import { DISCORD_INVITE as DISCORD } from "@/lib/discord";
import type { SiteText } from "@/lib/site-text";

import { BACKSTAGE_HREF } from "./backstage";
import BrandIcon from "./BrandIcon";
import { GITHUB, RELEASES } from "./links";

export default function LandingFooter({ t }: { t: SiteText }) {
  const newTab = <span className="sr-only">{t.newTab}</span>;
  return (
    <footer className="bn-footer">
      <div className="bn-wrap">
        <Link href="/" className="bn-brand" aria-label="Spoken">
          <Image src="/landing/icons/spoken-192.png" alt="" width={64} height={64} unoptimized />
          <span className="bn-brand-name bn-display">Spoken</span>
        </Link>
        <nav aria-label={t.footer.label}>
          <a href={RELEASES} target="_blank" rel="noreferrer">
            <BrandIcon name="github" size={16} />
            {t.footer.releases}
            {newTab}
          </a>
          <a href={GITHUB} target="_blank" rel="noreferrer">
            <BrandIcon name="github" size={16} />
            GitHub{newTab}
          </a>
          <a href={DISCORD} target="_blank" rel="noreferrer">
            <BrandIcon name="discord" size={16} />
            Discord{newTab}
          </a>
          <Link href={BACKSTAGE_HREF}>{t.footer.browse}</Link>
          <Link href="/contribute">{t.footer.contribute}</Link>
        </nav>
        <p>{t.footer.disclaimer}</p>
      </div>
    </footer>
  );
}
