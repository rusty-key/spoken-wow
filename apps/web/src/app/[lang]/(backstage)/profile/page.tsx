import type { Metadata } from "next";

import ApiKeySection from "@/components/ApiKeySection";
import VoiceStudioSection from "@/components/VoiceStudioSection";
import ApiTokenSection, { type TokenLang } from "@/components/ApiTokenSection";
import DeveloperCharactersSection from "@/components/DeveloperCharactersSection";
import UiLanguageSetting from "@/components/UiLanguageSetting";
import Link from "@/components/LocaleLink";
import { apiKeyStatus } from "@/lib/api-key";
import { agreementOf } from "@/lib/agreement/store";
import { charactersOf, memberTeams } from "@/lib/developer-characters/store";
import { viewerOf } from "@/lib/grants/store";
import { pageLang, pagePlace, readingLang, redirectToSignIn } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { allLangs } from "@/lib/lang";
import { langsWhere, roleLabel } from "@/lib/permissions";
import { mayWorkOnStories } from "@/lib/stories/access";
import { currentSession } from "@/lib/session";
import { aiLangs, spendsHere } from "@/lib/teams/kind";
import { listTokens } from "@/lib/tokens/store";
import { uiLangOf } from "@/lib/users/ui-language";
import { Contained } from "@/components/Width";

export const metadata: Metadata = { title: "Profile · Spoken" };

// The stored key's state changes underneath this page, and it is per-user, so nothing here
// can be cached between views.
export const dynamic = "force-dynamic";

/**
 * The account's own page.
 *
 * A redirect to /login rather than the 404 /admin and /voices give a member: every signed-in
 * user has a profile, so the only question here is who is asking, and signing in answers it.
 */
export default async function Page({ params }: { params: Promise<{ lang: string }> }) {
  const lang = await pageLang(params);
  const place = await pagePlace(lang);
  const t = (await uiText(await readingLang(lang))).profile;
  const session = await currentSession();
  if (!session) return redirectToSignIn(place);

  const role = session.user.role;
  const viewer = await viewerOf(session);
  const spends = await spendsHere(viewer);
  const textLangs = langsWhere(viewer, "text");
  const regenerateLangs = langsWhere(viewer, "regenerate");
  const generateLangs = await aiLangs(regenerateLangs);
  const storyLangs = allLangs().filter((code) => mayWorkOnStories(viewer, code));
  // Any of them backs text access.
  const tokenLangs: TokenLang[] = [...new Set([...textLangs, ...regenerateLangs, ...storyLangs])].map((code) => ({
    lang: code,
    generate: generateLangs.includes(code),
  }));
  // The status, never the key. Sent to a client component as props, so this is the shape
  // that decides what the browser can possibly learn.
  // Gemini and Claude judge voices on /voices/design, which is for whoever configures a language.
  const designs = (await aiLangs(langsWhere(viewer, "configure"))).length > 0;
  const [tokens, status, fishStatus, voiceStudioStatus, geminiStatus, anthropicStatus, uiLang, teams, agreements] = await Promise.all([
    listTokens(session.user.id),
    spends ? apiKeyStatus(session.user.id) : null,
    spends ? apiKeyStatus(session.user.id, "fish") : null,
    spends ? apiKeyStatus(session.user.id, "voicestudio") : null,
    designs ? apiKeyStatus(session.user.id, "gemini") : null,
    designs ? apiKeyStatus(session.user.id, "anthropic") : null,
    uiLangOf(session.user.id),
    memberTeams(session.user.id),
    agreementOf(session.user.id),
  ]);
  const { standing: agreement, latest: lastAgreement } = agreements;
  const characters = teams.length > 0 ? await charactersOf(session.user.id) : [];
  // Shown to whoever records, and to whoever once accepted: a withdrawn actor may want back in.
  const showsAgreement = langsWhere(viewer, "record").length > 0 || lastAgreement !== null;

  return (
    <main className="pt-6 pb-36">
      <Contained>
        <h1 className="text-xl font-semibold">{t.title}</h1>

        <dl className="mt-4 mb-8 grid max-w-md grid-cols-[6rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t.email}</dt>
          <dd>{session.user.email}</dd>
          <dt className="text-muted-foreground">{t.role}</dt>
          <dd>
            <span className="rounded border px-1.5 text-xs uppercase">{roleLabel(role)}</span>
          </dd>
        </dl>

        <div className="mb-8">
          <UiLanguageSetting initial={uiLang} />
        </div>

        {showsAgreement && (
          <p className="mb-8 max-w-xl text-sm">
            {agreement
              ? `You accepted the voice actor agreement on ${new Date(agreement.acceptedAt).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" })}, credited as ${agreement.creditName}. `
              : "You have not accepted the current voice actor agreement, so you cannot upload recordings. "}
            <Link href="/agreement" className="text-foreground underline underline-offset-2">
              {agreement ? "See it, get a copy or withdraw" : "Read and accept it"}
            </Link>
          </p>
        )}

        <p className="mb-8 text-sm">
          <Link href="/request-team" className="text-foreground underline underline-offset-2">
            {t.startTeam}
          </Link>
        </p>

        {spends ? (
          <div className="space-y-10">
            {/* Which one is spent with, and how, is per language on Voices; only the keys,
                which are the account's, live here. */}
            <p className="text-muted-foreground max-w-xl text-sm">
              {t.generatorBefore}
              <Link href="/voices" className="text-foreground underline underline-offset-2">
                {t.voicesLink}
              </Link>
              {t.generatorAfter}
            </p>
            <ApiKeySection initial={status} />
            <ApiKeySection initial={fishStatus} provider="fish" />
            <VoiceStudioSection initial={voiceStudioStatus} />
            {designs ? <ApiKeySection initial={geminiStatus} provider="gemini" /> : null}
            {designs ? <ApiKeySection initial={anthropicStatus} provider="anthropic" /> : null}
          </div>
        ) : (
          // Said rather than hidden: a member who has been told "go and regenerate that line"
          // needs to know which of the two things they are missing.
          <p className="text-muted-foreground max-w-xl text-sm">
            {t.needsRegenerateBefore}
            <strong className="text-foreground">{t.regenerateWord}</strong>
            {t.needsRegenerateAfter}
          </p>
        )}
        {/* Shown to every member: any of them may submit a community pack with a token. */}
        <ApiTokenSection langs={tokenLangs} initial={tokens} />
        {/* Only a team has an admin to approve a character. */}
        {teams.length > 0 ? <DeveloperCharactersSection teams={teams} initial={characters} /> : null}
      </Contained>
    </main>
  );
}
