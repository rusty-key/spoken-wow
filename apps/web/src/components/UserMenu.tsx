"use client";

import Link from "@/components/LocaleLink";
import { useGrants, usePendingPacks } from "@/components/GrantsProvider";
import { useLang, usePlace } from "@/components/LangProvider";
import { useCan } from "@/components/useCan";
import { Menu, ShieldCheck } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import LanguageSwitcher, { useOfferedLanguages } from "@/components/LanguageSwitcher";
import PendingCount, { packsWaiting } from "@/components/PendingCount";
import { useUiText } from "@/components/UiTextProvider";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { signOut, useSession } from "@/lib/auth-client";
import { signInHref } from "@/lib/auth-return";
import { seesFeature } from "@/lib/features";
import { BASE_LANG, localeHref, stripLang, type Lang, type Place } from "@/lib/lang";
import { isAdmin, langsWhere, roleLabel, seesBackstage, worksIn } from "@/lib/permissions";
import { triages } from "@/lib/reports/reports";
import { cn } from "@/lib/utils";

/** The explorers, for whoever seesBackstage. */
const EXPLORERS = [
  { href: "/quests", key: "quests" },
  { href: "/places", key: "places" },
  { href: "/bosses", key: "bosses" },
  { href: "/readables", key: "readables" },
] as const;

const STORIES = { href: "/stories", key: "stories" } as const;

/**
 * What every visitor gets, signed in or not: the page an addon's Contribute button leads to,
 * which is also where a player uploads what they gathered.
 */
const CONTRIBUTE = { href: "/contribute", key: "contribute" } as const;

type MenuLink = {
  href: string;
  label: string;
  admin?: boolean;
  count?: { value: number; title: string };
  /** The path the link's section lives under, where that is not the link's own. */
  section?: string;
  /** Opens the page at this language and team rather than the page's. */
  place?: Place;
};

/** Must match site-nav.css's breakpoint (1200px, not the front page's 1020px: this bar carries more). */
const NARROW = "(width < 1200px)";

/**
 * How a link relates to the page the reader is on: "page" when it opens that page, "section" when
 * the page is under it (Admin on /admin/release), so assistive tech hears "current page" only once.
 */
function where(link: MenuLink, path: string): "page" | "section" | null {
  const target = link.href.split("?")[0];
  if (path === target) return "page";
  const section = link.section ?? target;
  return path === section || path.startsWith(`${section}/`) ? "section" : null;
}

function Links({
  links,
  column,
  path,
  onPick,
}: {
  links: MenuLink[];
  column?: boolean;
  path: string;
  onPick?: () => void;
}) {
  return links.map((link) => {
    const here = where(link, path);
    return (
      <Link
        key={link.href}
        // An object, which LocaleLink passes through without the page's language.
        href={link.place ? { pathname: localeHref(link.place, link.href) } : link.href}
        onClick={onPick}
        aria-current={here === "page" ? "page" : undefined}
        data-section={here === "section" ? "" : undefined}
        className={cn(column && "sn-item", link.admin && "sn-admin")}
      >
        {/* Gold and a shield, so the way into the admin pages does not read as one more section. */}
        {link.admin && <ShieldCheck aria-hidden />}
        {link.label}
        {link.count && <PendingCount {...link.count} />}
      </Link>
    );
  });
}

/**
 * The session indicator in the header.
 *
 * It reads the session in the browser rather than through a server component on purpose:
 * an RSC session read in the root layout would opt every page into dynamic rendering and
 * put a database round trip in front of every page view of a tool that is otherwise served
 * entirely off disk.
 */
export default function UserMenu() {
  const router = useRouter();
  const path = stripLang(usePathname()).path;
  const { data: session, isPending } = useSession();
  // Controlled, so choosing a link closes the menu: a Radix popover stays open across a
  // client-side navigation otherwise, hanging over the page it just opened.
  const [open, setOpen] = useState(false);
  const [burger, setBurger] = useState(false);
  // What this person may do in the page's language. Only that one: a Portuguese translator
  // on an English page is a member there, and is offered what a member is.
  const may = useCan();
  const grants = useGrants();
  const [pendingPacks] = usePendingPacks();
  const lang = useLang();
  const place = usePlace();
  const t = useUiText().menu;
  const staff = Boolean(session) && seesBackstage({ role: session?.user.role, grants });
  const stories = staff && seesFeature(session?.user.role, "stories") ? [STORIES] : [];
  const sections = [...(staff ? EXPLORERS : []), ...stories, CONTRIBUTE].map((each) => ({
    href: each.href,
    label: t.sectionsNav[each.key],
  }));
  const languages = useOfferedLanguages(
    !isPending,
    `${session?.user.id ?? ""}:${session?.user.role ?? ""}`,
  );

  // A menu whose trigger the breakpoint hides would stay open over the page, so crossing it closes
  // both. Focus on a header control the new layout hides moves to one it shows; focus in the page
  // stays where it is.
  const crossed = useRef(false);
  useEffect(() => {
    const narrow = window.matchMedia(NARROW);
    const onChange = () => {
      // The language list is portalled out of the menu, but focus there is still focus in the menu.
      const inMenu = Boolean(document.activeElement?.closest('.sn-pop, [data-slot="select-content"]'));
      const inHeader = inMenu || Boolean(document.activeElement?.closest(".sn"));
      crossed.current = inMenu;
      setOpen(false);
      setBurger(false);
      if (inHeader) {
        requestAnimationFrame(() => {
          // A closing menu is still on screen here, so focus in one always moves.
          const now = document.activeElement as HTMLElement | null;
          if (!inMenu && now && now !== document.body && now.getClientRects().length > 0) return;
          document.querySelector<HTMLElement>(narrow.matches ? ".sn-burger" : ".sn .bn-links a")?.focus();
        });
      }
    };
    narrow.addEventListener("change", onChange);
    return () => narrow.removeEventListener("change", onChange);
  }, []);
  const keepFocus = (event: Event) => {
    if (!crossed.current) return;
    event.preventDefault();
    crossed.current = false;
  };

  const role = session?.user.role;
  // The team worked in on this page: the address's, else a member's only one, else the core team.
  // A voice actor team has no AI pages, whatever the person may do elsewhere in the language.
  const teams = languages.offered.find((language) => language.code === lang)?.teams;
  const acting =
    teams?.find((team) => team.slug === place.team) ?? (teams?.length === 1 ? teams[0] : teams?.find((team) => team.core));
  const ai = acting?.kind !== "va";
  // Everything only a signed-in person can reach, in one menu rather than a header row that
  // grew a button per role until it wrapped.
  const links: MenuLink[] = !session
    ? []
    : [
        // Anybody who spends in the page's language: it is where they choose their generator.
        // canViewVoices, in the page's language like the rest.
        ai && (may("regenerate") || may("configure")) && {
          href: "/voices",
          label: t.voices,
        },
        // Each of these is the page's language's own, and gated on the same capability there as
        // the page it opens -- so a link is never offered to a page that would answer 404.
        ai && may("configure") && { href: "/lexicon", label: t.pronunciation },
        triages(may) && { href: "/reports", label: t.reports },
        may("text") && { href: "/contributions", label: t.contributions },
        may("text") && { href: "/player-words", label: t.playerWords },
        may("edit") && { href: "/missing-audio", label: t.missingAudio },
        // Every maintainer of the language reads the list; the page decides what each may change.
        ai && worksIn({ role, grants }, lang) && { href: "/npcs", label: t.npcs },
        // Who did what in this language: for whoever answers for the grants in it.
        may("admin") && { href: "/activity", label: t.activity },
        // Not per language: a pack names its own.
        { href: "/packs", label: t.myPacks },
        // Everyone signed in has one, and for somebody who may regenerate it is where their key
        // lives - which is the thing standing between them and the Regenerate button.
        { href: "/profile", label: t.profile },
      ].filter((link): link is MenuLink => Boolean(link));

  // In the header row rather than the menu: it is where an admin works, not a setting. A team's
  // admin pages act on the page's language, so a team's admin on another language's page is taken
  // to their own. The site's own administration is apart: it belongs to no language or team.
  const administered = session ? langsWhere({ role, grants }, "admin") : [];
  // A member is offered only their own team of a language, so the one listed is theirs.
  const ownTeamIn = (code: Lang): Place => {
    const team = languages.offered.find((language) => language.code === code)?.teams?.[0];
    return { lang: code, team: team && !team.core ? team.slug : null };
  };
  const admin = ([
    administered.length > 0 && {
      href: "/admin/dashboard",
      place: isAdmin(role) ? undefined : ownTeamIn(administered.includes(lang) ? lang : administered[0]),
      label: t.admin,
      admin: true,
      // The link opens the dashboard, but every admin page is this link's section.
      section: "/admin",
    },
    isAdmin(role) && {
      href: "/back",
      place: { lang: BASE_LANG, team: null },
      label: t.siteAdmin,
      admin: true,
      // Only a site admin decides packs.
      count: packsWaiting(pendingPacks),
    },
  ] as (MenuLink | false)[]).filter((link): link is MenuLink => Boolean(link));

  function signOutAndRefresh() {
    setOpen(false);
    setBurger(false);
    signOut().then(() => router.refresh());
  }

  const account = session ? (
    <div className="sn-account">
      <span>{session.user.email}</span>
      <span className="sn-role">{roleLabel(role)}</span>
    </div>
  ) : null;

  const loginHref = signInHref(path);
  const signIn: MenuLink[] = [
    { href: loginHref, label: t.signIn },
    { href: signInHref(path, "/register"), label: t.register },
  ];

  return (
    <>
      <nav className="bn-links" aria-label={t.sections}>
        <Links links={sections} path={path} />
        <Links links={admin} path={path} />
      </nav>
      <div className="bn-nav-end">
        <div className="sn-wide">
          <LanguageSwitcher languages={languages} />
        </div>
        {/* Nothing until the session resolves, so a signed-in reader never sees "Sign in" flash. */}
        {isPending ? null : !session ? (
          // One gold "Sign in", as on the front page; the login page links to Register.
          <Link className="bn-btn bn-btn-primary bn-btn-sm sn-wide" href={loginHref}>
            {t.signIn}
          </Link>
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button type="button" className="bn-btn bn-btn-sm sn-wide">
                {t.profile}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="bn-theme sn-pop" onCloseAutoFocus={keepFocus}>
              {account}
              <Links links={links} column path={path} onPick={() => setOpen(false)} />
              <div className="sn-rule" />
              <button type="button" className="sn-item" onClick={signOutAndRefresh}>
                {t.signOut}
              </button>
            </PopoverContent>
          </Popover>
        )}

        <Popover
          open={burger}
          onOpenChange={(next) => {
            setBurger(next);
            if (next) languages.retry();
          }}
        >
          <PopoverTrigger asChild>
            <button type="button" className="sn-burger" aria-label={t.menu}>
              <Menu size={20} aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="bn-theme sn-pop" onCloseAutoFocus={keepFocus}>
            <div className="sn-pop-lang">
              <LanguageSwitcher languages={languages} />
            </div>
            <Links
              links={sections}
              column
              path={path}
              onPick={() => setBurger(false)}
            />
            <div className="sn-rule" />
            {isPending ? null : session ? (
              <>
                {account}
                <Links links={[...admin, ...links]} column path={path} onPick={() => setBurger(false)} />
                <div className="sn-rule" />
                <button type="button" className="sn-item" onClick={signOutAndRefresh}>
                  {t.signOut}
                </button>
              </>
            ) : (
              <Links links={signIn} column path={path} onPick={() => setBurger(false)} />
            )}
          </PopoverContent>
        </Popover>
      </div>
    </>
  );
}
