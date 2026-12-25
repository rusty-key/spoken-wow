"use client";

import Link from "@/components/LocaleLink";
import { useSignInHref } from "@/components/useSignInHref";
import { BACKSTAGE_HREF } from "./backstage";
import { useSiteText } from "./SiteTextProvider";
import { useLandingSession } from "./useLandingSession";

/** The top bar's sign-in button, or the way into Backstage once there is a session. */
export default function NavSession({ home = false }: { home?: boolean }) {
  const loginHref = useSignInHref();
  const t = useSiteText();
  const { session, pending } = useLandingSession();
  if (pending) {
    return (
      <span className="bn-btn bn-btn-sm" aria-hidden="true" style={{ visibility: "hidden" }}>
        {t.nav.backstage}
      </span>
    );
  }
  if (session) {
    return (
      <Link className="bn-btn bn-btn-primary bn-btn-sm" href={BACKSTAGE_HREF}>
        {t.nav.backstage}
      </Link>
    );
  }
  // Only the front page has the sign-in panel to jump to.
  return home ? (
    <a className="bn-btn bn-btn-primary bn-btn-sm" href="#backstage">
      {t.nav.signIn}
    </a>
  ) : (
    <Link className="bn-btn bn-btn-primary bn-btn-sm" href={loginHref}>
      {t.nav.signIn}
    </Link>
  );
}
