import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BackHeaderView } from "@/components/AdminHeaderView";
import ApiTokenTable from "@/components/ApiTokenTable";
import LanguageTable from "@/components/LanguageTable";
import UserSearch from "@/components/UserSearch";
import UserTable from "@/components/UserTable";
import VoiceEmailsPanel from "@/components/VoiceEmailsPanel";
import { userIdsWithApiKey } from "@/lib/api-key";
import { listGrants, viewerOf } from "@/lib/grants/store";
import { langName } from "@/lib/lang";
import { languageStates } from "@/lib/languages/store";
import { isAdmin } from "@/lib/permissions";
import { currentSession } from "@/lib/session";
import { readingLang } from "@/lib/lang-server";
import { uiText } from "@/lib/ui-text";
import { listAllTokens } from "@/lib/tokens/store";
import { userSortOf } from "@/lib/users/sort";
import { listUsers } from "@/lib/users/store";
import { waitingAddresses } from "@/lib/voice-feedback/follow";
import { Contained, Wide } from "@/components/Width";

export const metadata: Metadata = { title: "Users · Spoken" };

export const dynamic = "force-dynamic";

/** Users per page, oldest first. */
const PAGE_SIZE = 25;

/**
 * Every user on the site, the languages and the API tokens: the site admin's alone, since they
 * span every language. A 404 for everyone else.
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ lang: string }>;
  searchParams: Promise<{ page?: string; q?: string; sort?: string; dir?: string }>;
}) {
  const session = await currentSession();
  const viewer = await viewerOf(session);
  if (!session || !viewer || !isAdmin(viewer.role)) notFound();

  const t = (await uiText(await readingLang((await params).lang))).admin;
  const query = await searchParams;
  const page = Math.max(1, Number.parseInt(query.page ?? "", 10) || 1);
  const q = query.q?.trim() ?? "";
  const sort = userSortOf(query.sort, query.dir);
  const [{ users, total }, grants, keyed, languages, tokens, waiting] = await Promise.all([
    listUsers({ q, sort, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    listGrants(),
    // Which accounts hold a key, and nothing else about it. An admin hands out what
    // spends, so they must be able to take back what it spends with; reading a
    // colleague's credential is not part of that, so no value crosses this boundary --
    // not even the redacted hint the owner sees on their own profile.
    userIdsWithApiKey(),
    languageStates(),
    listAllTokens(),
    waitingAddresses(),
  ]);

  return (
    <main className="pb-36">
      <BackHeaderView
        tab="users"
        description={t.usersLede}
      />
      <Wide>
        <UserSearch q={q} sort={sort} />
        <UserTable
          // Remounted per page, search and sort: the table keeps what it was given in state.
          key={`${page}:${q}:${sort.column}:${sort.direction}`}
          users={users}
          grants={grants}
          currentUserId={session.user.id}
          keyedUserIds={keyed}
          q={q}
          sort={sort}
          page={{ page, pageCount: Math.ceil(total / PAGE_SIZE) }}
        />
      </Wide>
      <Contained>
        <h2 className="mt-10 text-lg font-semibold">{t.languagesHeading}</h2>
        <p className="text-muted-foreground mt-1 mb-4 text-sm">{t.languagesLede}</p>
        <LanguageTable initial={languages.map((state) => ({ ...state, name: langName(state.code) }))} />
        <ApiTokenTable initial={tokens} />
        <VoiceEmailsPanel initialWaiting={waiting} />
      </Contained>
    </main>
  );
}
