import type { SiteText } from "@/lib/site-text";
import WithLink from "@/lib/site-text/WithLink";

import BrandIcon from "./BrandIcon";
import { MANAGER_DOWNLOADS, MANAGER_URL } from "./links";

export default function ManagerDownloads({ t, newTab }: { t: SiteText["install"]; newTab: string }) {
  return (
    <>
      <div className="bn-dl">
        <a className="bn-btn bn-btn-primary" href={MANAGER_DOWNLOADS.windows}>
          <BrandIcon name="windows" />
          {t.windows}
        </a>
        <a className="bn-btn" href={MANAGER_DOWNLOADS.mac}>
          <BrandIcon name="apple" />
          {t.macArm}
        </a>
        <a className="bn-btn" href={MANAGER_DOWNLOADS.macIntel}>
          <BrandIcon name="apple" />
          {t.macIntel}
        </a>
        <a className="bn-btn" href={MANAGER_DOWNLOADS.linux}>
          <BrandIcon name="linux" />
          {t.linux}
        </a>
        <a className="bn-btn" href={MANAGER_DOWNLOADS.linuxDeb}>
          <BrandIcon name="linux" />
          {t.linuxDeb}
        </a>
        <a className="bn-btn" href={MANAGER_DOWNLOADS.linuxRpm}>
          <BrandIcon name="linux" />
          {t.linuxRpm}
        </a>
      </div>
      <p className="bn-note">
        <WithLink
          text={t.otherFiles}
          link={
            <a href={MANAGER_URL} target="_blank" rel="noreferrer">
              {t.releasePage}
              <span className="sr-only">{newTab}</span>
            </a>
          }
        />
      </p>
    </>
  );
}
