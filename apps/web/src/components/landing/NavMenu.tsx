"use client";

import { useEffect, useRef } from "react";

import { useLang, usePlace } from "@/components/LangProvider";
import { localeHref } from "@/lib/lang";

import { NAV } from "./nav";
import { useSiteText } from "./SiteTextProvider";

/**
 * The section links in a menu, for the widths where the top bar has no room for them. Off the
 * front page they lead back to its sections.
 */
export default function NavMenu({ home = false }: { home?: boolean }) {
  const t = useSiteText();
  const lang = useLang();
  const place = usePlace();
  const menu = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (menu.current) menu.current.open = false;
  };

  // A tap outside the open menu closes it; <details> does not do that itself.
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (menu.current?.open && !menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, []);

  return (
    <details
      ref={menu}
      className="bn-menu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          close();
          menu.current?.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={t.nav.menu}>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M3 5h14M3 10h14M3 15h14" />
        </svg>
      </summary>
      <nav aria-label={t.nav.menu}>
        {NAV.map((link) => (
          <a key={link.href} href={home ? link.href : localeHref(place, `/${link.href}`)} onClick={close}>
            {t.nav[link.key]}
          </a>
        ))}
      </nav>
    </details>
  );
}
