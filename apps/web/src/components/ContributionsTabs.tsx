"use client";

import { Chips } from "@/components/backstage/Tabs";
import { usePlace } from "@/components/LangProvider";
import { useUiText } from "@/components/UiTextProvider";
import type { PendingCounts } from "@/lib/contributions/pending";
import { SECTIONS, type Section } from "@/lib/contributions/query";
import { localeHref, type Lang } from "@/lib/lang";
import { hasObservedNames } from "@/lib/names/has-observed";

/**
 * The sections of /contributions as chips, each with how many new rows wait in it, corrections to
 * lines the corpus has included. Links, not client state: each section is its own page.
 */
export default function ContributionsTabs({
  lang,
  section,
  pending,
  names,
}: {
  lang: Lang;
  section: Section | "names";
  pending?: PendingCounts;
  names?: number;
}) {
  const t = useUiText().pages;
  const place = usePlace();
  return (
    <Chips
      label={t.sections}
      active={section}
      tabs={[
        ...SECTIONS.map((key) => ({
          value: key,
          label: t.tabs[key],
          href: localeHref(place, `/contributions/${key}`),
          count: pending?.sections[key],
        })),
        ...(!hasObservedNames(lang)
          ? []
          : [
              {
                value: "names",
                label: t.tabs.names,
                href: localeHref(place, "/contributions/names"),
                count: names,
              },
            ]),
      ]}
    />
  );
}
