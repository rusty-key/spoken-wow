import type { SiteText } from "@/lib/site-text";

export default function ManagerSteps({ t }: { t: SiteText["manager"] }) {
  return (
    <ol className="bn-steps">
      <li>
        <strong>{t.step1}</strong>
        <span>{t.step1Text}</span>
      </li>
      <li>
        <strong>{t.step2}</strong>
        <span>{t.step2Text}</span>
      </li>
      <li>
        <strong>{t.step3}</strong>
        <span>{t.step3Text}</span>
      </li>
    </ol>
  );
}
